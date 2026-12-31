import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import {
  IMPACT_FLAG,
  IMPACT_OFFICERS,
  ImpactImportSchema,
  ImpactIndicatorSchema,
  type ImpactImportInput,
  type ImpactIndicatorInput,
  type ImpactIndicator,
  type ImpactImport,
  type ImpactPage,
  type ImpactValue,
  type ImpactLocation,
} from '@/lib/groups/project-impact';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import { isFeatureEnabled } from './feature-flags.service';
import { getImpactTemplate, planImpactTemplate, type ImpactTemplate } from '@/lib/groups/project-impact-templates';

const PAGE_SIZE = 15;
const MAX_INDICATORS = 100;
const MAX_IMPORTS = 250;
const OFFICERS: readonly string[] = IMPACT_OFFICERS;

export function impactEligibleRole(role: string) {
  return OFFICERS.includes(role);
}

// Actual group context is supplied by withAuth, never request body. The flag
// has an explicit fail-closed missing-key behavior. Recheck active role even
// for a signed token, rather than relying on its cached role for review.
// Check live group state, account status and workspace as well; this sensitive
// module must not inherit the general workspace cache or stale JWT lifecycle.
export async function projectImpactEnabled(db: PoolClient, ctx: TenantContext): Promise<boolean> {
  if (!impactEligibleRole(ctx.role) || !ctx.groupId || ctx.enterpriseReadOnly) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM group_members gm
     JOIN members m ON m.id=gm.member_id AND m.is_active
     JOIN groups g ON g.id=gm.group_id AND g.is_active AND g.status='active' AND g.suspended_at IS NULL
       AND (g.workspace_modules IS NULL OR 'projects'=ANY(g.workspace_modules))
     WHERE gm.group_id=$1 AND gm.member_id=$2 AND gm.status='active' AND gm.role::text=$3`,
    [ctx.groupId, ctx.userId, ctx.role],
  );
  if (!rows.length) return false;
  return isFeatureEnabled(db, IMPACT_FLAG, { groupId: ctx.groupId }, { missing: false, onlyAppliesTo: 'group' });
}

export async function projectImpactAccess(db: PoolClient, ctx: TenantContext, projectId: string, lock = false) {
  if (!(await projectImpactEnabled(db, ctx)))
    throw new ForbiddenError('Project Impact is not available for this group or role.');
  const { rows } = await db.query<{ id: string; name: string }>(
    'SELECT id,name FROM group_projects WHERE group_id=$1 AND id=$2' + (lock ? ' FOR NO KEY UPDATE' : ''),
    [ctx.groupId, projectId],
  );
  if (!rows[0]) throw new NotFoundError('Project');
  return rows[0];
}
const canonicalDecimal = (value: string | null): string | null => {
  if (value === null) return null;
  const [whole, fraction = ''] = value.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return whole === '-0' && !trimmed ? '0' : trimmed ? whole + '.' + trimmed : whole;
};
const stableOrder = <T>(rows: T[]) =>
  [...rows].sort((a, b) => {
    const sa = JSON.stringify(a),
      sb = JSON.stringify(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
/** Order-independent replay identity; exact decimal strings are canonicalized. */
export function impactImportDigest(input: ImpactImportInput) {
  const b = ImpactImportSchema.parse(input);
  return createHash('sha256')
    .update(
      JSON.stringify({
        sourceLabel: b.sourceLabel,
        sourceVersion: b.sourceVersion,
        privacyReviewed: b.privacyReviewed,
        values: stableOrder(b.values.map((v) => ({ ...v, value: canonicalDecimal(v.value) }))),
        locations: stableOrder(b.locations),
      }),
    )
    .digest('hex');
}

const indicatorFields =
  'id,code,version,name,definition,unit,cadence,aggregation,target::text AS target,owner_label AS "ownerLabel"';
const importFields =
  'id,source_label AS "sourceLabel",source_version AS "sourceVersion",status,created_by AS "createdBy",created_at::text AS "createdAt",reviewed_at::text AS "reviewedAt",reviewed_by AS "reviewedBy"';

export async function auditProjectImpact(
  db: PoolClient,
  ctx: TenantContext,
  action: string,
  id: string,
  metadata: Record<string, unknown>,
) {
  await db.query(
    'INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values) VALUES ($1,$2,$3,$4,$5,$6)',
    [ctx.groupId, ctx.userId, 'project_impact.' + action, 'project_impact', id, JSON.stringify(metadata)],
  );
}

async function insertImpactIndicator(db: PoolClient, ctx: TenantContext, projectId: string, i: ImpactIndicatorInput) {
  const {
    rows: [created],
  } = await db.query<ImpactIndicator>(
    'INSERT INTO project_impact_indicators(group_id,project_id,code,version,name,definition,unit,cadence,aggregation,target,owner_label,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ' +
      indicatorFields,
    [
      ctx.groupId,
      projectId,
      i.code,
      i.version,
      i.name,
      i.definition,
      i.unit,
      i.cadence,
      i.aggregation,
      i.target,
      i.ownerLabel,
      ctx.userId,
    ],
  );
  await auditProjectImpact(db, ctx, 'indicator_created', created.id, {
    projectId,
    code: i.code,
    version: i.version,
  });
  return created;
}

export const projectImpactService = {
  async page(ctx: TenantContext, projectId: string, page: number, selectedId?: string): Promise<ImpactPage> {
    if (!Number.isInteger(page) || page < 1 || page > 100) throw new ValidationError('Invalid import page.');
    return withDb(ctx, async (db) => {
      const project = await projectImpactAccess(db, ctx, projectId);
      const g = ctx.groupId;
      const { rows: indicators } = await db.query<ImpactIndicator>(
        'SELECT ' +
          indicatorFields +
          ' FROM project_impact_indicators WHERE group_id=$1 AND project_id=$2 ORDER BY code,version',
        [g, projectId],
      );
      const { rows: imports } = await db.query<ImpactImport>(
        `SELECT ${importFields},
          (SELECT count(*)::int FROM project_impact_values v WHERE v.group_id=b.group_id AND v.project_id=b.project_id AND v.import_id=b.id) AS "valueCount",
          (SELECT count(*)::int FROM project_impact_locations l WHERE l.group_id=b.group_id AND l.project_id=b.project_id AND l.import_id=b.id) AS "locationCount"
         FROM project_impact_imports b WHERE group_id=$1 AND project_id=$2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
        [g, projectId, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE],
      );
      const items = imports.slice(0, PAGE_SIZE);
      // A batch must belong to this project's current page (and same owner).
      // Do not silently select another project or fetch an arbitrary UUID.
      const selected = selectedId ? items.find((i) => i.id === selectedId) : items[0];
      if (selectedId && !selected) throw new NotFoundError('Import');
      let values: ImpactValue[] = [];
      let locations: ImpactLocation[] = [];
      if (selected) {
        const v = await db.query<Omit<ImpactValue, 'status' | 'sourceLabel' | 'sourceVersion'>>(
          'SELECT id,import_id AS "importId",indicator_id AS "indicatorId",period_start::text AS "periodStart",period_end::text AS "periodEnd",observed_value::text AS value,source_ref AS "sourceRef" FROM project_impact_values WHERE group_id=$1 AND project_id=$2 AND import_id=$3 ORDER BY indicator_id,period_start,period_end,id',
          [g, projectId, selected.id],
        );
        values = v.rows.map((row) => ({
          ...row,
          status: selected.status,
          sourceLabel: selected.sourceLabel,
          sourceVersion: selected.sourceVersion,
        }));
        const l = await db.query<Omit<ImpactLocation, 'status' | 'sourceLabel' | 'sourceVersion'>>(
          'SELECT id,import_id AS "importId",label,region,latitude::float8,longitude::float8,kind,precision,confidence,public_source_url AS "publicSourceUrl",source_ref AS "sourceRef" FROM project_impact_locations WHERE group_id=$1 AND project_id=$2 AND import_id=$3 ORDER BY label,region,id',
          [g, projectId, selected.id],
        );
        locations = l.rows.map((row) => ({
          ...row,
          status: selected.status,
          sourceLabel: selected.sourceLabel,
          sourceVersion: selected.sourceVersion,
        }));
      }
      return {
        enabled: true,
        project,
        indicators,
        imports: items,
        values,
        locations,
        page,
        hasNext: imports.length > PAGE_SIZE,
        selectedImportId: selected?.id ?? null,
      };
    });
  },
  async createIndicator(ctx: TenantContext, projectId: string, input: ImpactIndicatorInput): Promise<ImpactIndicator> {
    const i = ImpactIndicatorSchema.parse(input);
    return withTransaction(ctx, async (db) => {
      await projectImpactAccess(db, ctx, projectId, true);
      const {
        rows: [count],
      } = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM project_impact_indicators WHERE group_id=$1 AND project_id=$2',
        [ctx.groupId, projectId],
      );
      if (count.n >= MAX_INDICATORS) throw new ValidationError('Pilot indicator limit reached.');
      return insertImpactIndicator(db, ctx, projectId, i);
    });
  },
  async applyTemplate(ctx: TenantContext, projectId: string, templateId: ImpactTemplate['id'], version: number) {
    const template = getImpactTemplate(templateId, version);
    if (!template) throw new ValidationError('Unknown project template version.');
    // Parse every catalog definition before any writes. Project lock serializes
    // competing template/manual definition writes; conflict rolls back all inserts.
    const definitions = template.definitions.map((definition) => ImpactIndicatorSchema.parse(definition));
    return withTransaction(ctx, async (db) => {
      await projectImpactAccess(db, ctx, projectId, true);
      const { rows: existing } = await db.query<ImpactIndicator>(
        'SELECT ' + indicatorFields + ' FROM project_impact_indicators WHERE group_id=$1 AND project_id=$2',
        [ctx.groupId, projectId],
      );
      const plan = planImpactTemplate({ ...template, definitions }, existing);
      if (plan.some((row) => row.status === 'conflict'))
        throw new ConflictError(
          'An existing definition differs from the template or uses a newer version. Resolve the conflict without overwriting existing definitions.',
        );
      const missing = plan.filter((row) => row.status === 'missing');
      if (existing.length + missing.length > MAX_INDICATORS)
        throw new ValidationError('Pilot indicator limit reached.');
      for (const row of missing) await insertImpactIndicator(db, ctx, projectId, row.definition);
      if (missing.length)
        await auditProjectImpact(db, ctx, 'template_applied', projectId, {
          projectId,
          templateId,
          templateVersion: version,
          createdCount: missing.length,
          existingCount: plan.length - missing.length,
        });
      return {
        templateId,
        templateVersion: version,
        createdCount: missing.length,
        existingCount: plan.length - missing.length,
        replayed: missing.length === 0,
      };
    });
  },
  async stage(ctx: TenantContext, projectId: string, input: ImpactImportInput) {
    const batch = ImpactImportSchema.parse(input),
      digest = impactImportDigest(batch);
    return withTransaction(ctx, async (db) => {
      await projectImpactAccess(db, ctx, projectId, true);
      const g = ctx.groupId;
      const {
        rows: [existing],
      } = await db.query<{ id: string; status: string; source_digest: string }>(
        'SELECT id,status,source_digest FROM project_impact_imports WHERE group_id=$1 AND project_id=$2 AND source_label=$3 AND source_version=$4',
        [g, projectId, batch.sourceLabel, batch.sourceVersion],
      );
      if (existing) {
        if (existing.source_digest !== digest)
          throw new ConflictError(
            'This source/version was already staged with different content. Use a new source version for a corrected import.',
          );
        return { id: existing.id, status: existing.status, replayed: true };
      }
      const {
        rows: [count],
      } = await db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM project_impact_imports WHERE group_id=$1 AND project_id=$2',
        [g, projectId],
      );
      if (count.n >= MAX_IMPORTS)
        throw new ValidationError('Pilot import limit reached. Review storage and retention before extending.');
      const { rows: indicators } = await db.query<{ id: string; code: string; version: number }>(
        'SELECT id,code,version FROM project_impact_indicators WHERE group_id=$1 AND project_id=$2',
        [g, projectId],
      );
      const ids = new Map(indicators.map((i) => [i.code + ':' + i.version, i.id]));
      const values = batch.values.map((v) => {
        const indicator_id = ids.get(v.indicatorCode + ':' + v.indicatorVersion);
        if (!indicator_id) throw new ValidationError('Create the referenced indicator definition/version first.');
        return {
          indicator_id,
          period_start: v.periodStart,
          period_end: v.periodEnd,
          observed_value: canonicalDecimal(v.value),
          source_ref: v.sourceRef,
        };
      });
      const {
        rows: [created],
      } = await db.query<{ id: string; status: string }>(
        'INSERT INTO project_impact_imports(group_id,project_id,source_label,source_version,source_digest,privacy_reviewed,created_by) VALUES ($1,$2,$3,$4,$5,true,$6) RETURNING id,status',
        [g, projectId, batch.sourceLabel, batch.sourceVersion, digest, ctx.userId],
      );
      if (values.length)
        await db.query(
          `INSERT INTO project_impact_values(group_id,project_id,import_id,indicator_id,period_start,period_end,observed_value,source_ref)
          SELECT $1,$2,$3,v.indicator_id,v.period_start,v.period_end,v.observed_value,v.source_ref
          FROM jsonb_to_recordset($4::jsonb) AS v(indicator_id uuid,period_start date,period_end date,observed_value numeric,source_ref text)`,
          [g, projectId, created.id, JSON.stringify(values)],
        );
      if (batch.locations.length)
        await db.query(
          `INSERT INTO project_impact_locations(group_id,project_id,import_id,label,region,latitude,longitude,kind,precision,confidence,public_source_url,source_ref)
          SELECT $1,$2,$3,l.label,l.region,l.latitude,l.longitude,l.kind,l.precision,l.confidence,l."publicSourceUrl",l."sourceRef"
          FROM jsonb_to_recordset($4::jsonb) AS l(label text,region text,latitude numeric,longitude numeric,kind text,precision text,confidence text,"publicSourceUrl" text,"sourceRef" text)`,
          [g, projectId, created.id, JSON.stringify(batch.locations)],
        );
      await auditProjectImpact(db, ctx, 'import_staged', created.id, {
        projectId,
        valueCount: values.length,
        locationCount: batch.locations.length,
      });
      return { ...created, replayed: false };
    });
  },
  async review(ctx: TenantContext, projectId: string, importId: string, decision: 'approved' | 'rejected') {
    if (decision !== 'approved' && decision !== 'rejected')
      throw new ValidationError('Choose a valid review decision.');
    try {
      return await withTransaction(ctx, async (db) => {
        await projectImpactAccess(db, ctx, projectId, true);
        const {
          rows: [batch],
        } = await db.query<{ id: string; status: string; created_by: string }>(
          'SELECT id,status,created_by FROM project_impact_imports WHERE group_id=$1 AND project_id=$2 AND id=$3',
          [ctx.groupId, projectId, importId],
        );
        if (!batch) throw new NotFoundError('Import');
        if (batch.status === decision) return { id: batch.id, status: batch.status, replayed: true };
        if (batch.status !== 'pending')
          throw new ConflictError('This import has already been reviewed. Corrections require a new reviewed version.');
        if (batch.created_by === ctx.userId)
          throw new ForbiddenError('An independent officer must review this import.');
        const {
          rows: [reviewed],
        } = await db.query<{ id: string; status: string }>(
          "UPDATE project_impact_imports SET status=$4,reviewed_by=$5,reviewed_at=now() WHERE group_id=$1 AND project_id=$2 AND id=$3 AND status='pending' RETURNING id,status",
          [ctx.groupId, projectId, importId, decision, ctx.userId],
        );
        if (!reviewed) throw new ConflictError('Import review changed; refresh and try again.');
        await auditProjectImpact(db, ctx, 'import_' + decision, reviewed.id, { projectId });
        return { ...reviewed, replayed: false };
      });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '23P01')
        throw new ConflictError(
          'This import overlaps an approved indicator period or duplicates a location reference. Reconcile these records before approval.',
        );
      throw error;
    }
  },
};
