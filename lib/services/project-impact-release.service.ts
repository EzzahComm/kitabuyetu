import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import {
  IMPACT_SHARING_FLAG,
  ImpactReleaseInputSchema,
  ImpactReleasePayloadSchema,
  buildImpactRelease,
  type ImpactRelease,
  type ImpactReleaseInput,
} from '@/lib/groups/project-impact-report';
import { projectImpactAccess, auditProjectImpact } from './project-impact.service';
import { loadImpactReport } from './project-impact-report.service';
import { isFeatureEnabled } from './feature-flags.service';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/utils/errors';

export async function impactSharingEnabled(db: PoolClient, groupId: string) {
  return isFeatureEnabled(db, IMPACT_SHARING_FLAG, { groupId }, { missing: false, onlyAppliesTo: 'group' });
}
async function requireSharing(db: PoolClient, ctx: TenantContext, projectId: string, lock = false) {
  await projectImpactAccess(db, ctx, projectId, lock);
  if (!(await impactSharingEnabled(db, ctx.groupId)))
    throw new ForbiddenError('Snapshot sharing is not enabled for this group.');
}
const fields =
  'id,audience,organization_id AS "organizationId",status,created_by AS "createdBy",created_at::text AS "createdAt",reviewed_at::text AS "reviewedAt",expires_at::text AS "expiresAt",expires_at<=now() AS expired,payload';
export const projectImpactReleaseService = {
  async list(ctx: TenantContext, projectId: string) {
    return withDb(ctx, async (db) => {
      await projectImpactAccess(db, ctx, projectId);
      if (!(await impactSharingEnabled(db, ctx.groupId))) return { enabled: false, items: [], organizations: [] };
      const { rows } = await db.query<ImpactRelease>(
        'SELECT ' +
          fields +
          " FROM project_impact_releases WHERE group_id=$1 AND project_id=$2 ORDER BY (status IN ('pending','approved') AND expires_at>now()) DESC,created_at DESC,id DESC LIMIT 20",
        [ctx.groupId, projectId],
      );
      const organizations =
        ctx.role === 'chairperson'
          ? (
              await db.query<{ id: string }>(
                "SELECT organization_id AS id FROM organization_group_access WHERE group_id=$1 AND status='approved' AND is_active ORDER BY organization_id LIMIT 100",
                [ctx.groupId],
              )
            ).rows
          : [];
      return {
        enabled: true,
        items: rows.map((row) => ({ ...row, payload: ImpactReleasePayloadSchema.parse(row.payload) })),
        organizations,
      };
    });
  },
  async publicArtifact(ctx: TenantContext, projectId: string, releaseId: string) {
    return withDb(ctx, async (db) => {
      await requireSharing(db, ctx, projectId);
      const {
        rows: [row],
      } = await db.query<ImpactRelease>(
        'SELECT ' +
          fields +
          " FROM project_impact_releases WHERE group_id=$1 AND project_id=$2 AND id=$3 AND audience='public' AND status='approved' AND expires_at>now()",
        [ctx.groupId, projectId, releaseId],
      );
      if (!row || !row.reviewedAt) throw new NotFoundError('Approved public release');
      return {
        schemaVersion: 1,
        audience: 'public',
        releaseId: row.id,
        reviewedAt: new Date(row.reviewedAt).toISOString(),
        expiresAt: new Date(row.expiresAt).toISOString(),
        snapshot: ImpactReleasePayloadSchema.parse(row.payload),
      };
    });
  },
  async stage(ctx: TenantContext, input: ImpactReleaseInput) {
    const v = ImpactReleaseInputSchema.parse(input);
    if (ctx.role !== 'chairperson') throw new ForbiddenError('The chairperson must request sharing.');
    return withTransaction(ctx, async (db) => {
      await requireSharing(db, ctx, v.projectId, true);
      if (v.organizationId) {
        const link = await db.query(
          "SELECT 1 FROM organization_group_access WHERE group_id=$1 AND organization_id=$2 AND status='approved' AND is_active",
          [ctx.groupId, v.organizationId],
        );
        if (!link.rowCount) throw new NotFoundError('Approved organization link');
      }
      // Serialize with imports/reviews using the same project lock. No caller-provided values.
      const report = await loadImpactReport(db, ctx, v.projectId, v.range);
      let payload;
      try {
        payload = buildImpactRelease(report, v.indicatorIds);
      } catch {
        throw new ValidationError('Choose distinct indicators with approved computable summaries.');
      }
      // Exclude generatedAt from retry identity; preserve the original immutable artifact.
      const digest = createHash('sha256')
        .update(
          JSON.stringify({ ...payload, generatedAt: null, audience: v.audience, organizationId: v.organizationId }),
        )
        .digest('hex');
      const prior = await db.query<{ id: string; status: string }>(
        "SELECT id,status FROM project_impact_releases WHERE group_id=$1 AND project_id=$2 AND source_digest=$3 AND status IN ('pending','approved') AND expires_at>now() ORDER BY created_at DESC LIMIT 1",
        [ctx.groupId, v.projectId, digest],
      );
      if (prior.rows[0]) return { ...prior.rows[0], replayed: true };
      const {
        rows: [count],
      } = await db.query<{ n: number; active: number }>(
        "SELECT count(*)::int AS n,count(*) FILTER(WHERE status IN ('pending','approved') AND expires_at>now())::int AS active FROM project_impact_releases WHERE group_id=$1 AND project_id=$2",
        [ctx.groupId, v.projectId],
      );
      if (count.active >= 20) throw new ValidationError('Resolve or revoke an active snapshot before making another.');
      if (count.n >= 100) throw new ValidationError('Release limit reached. Review retention before extending.');
      const {
        rows: [row],
      } = await db.query<{ id: string; status: string }>(
        'INSERT INTO project_impact_releases(group_id,project_id,audience,organization_id,payload,source_digest,privacy_reviewed,created_by) VALUES($1,$2,$3,$4,$5,$6,true,$7) RETURNING id,status',
        [ctx.groupId, v.projectId, v.audience, v.organizationId, JSON.stringify(payload), digest, ctx.userId],
      );
      await auditProjectImpact(db, ctx, 'release_staged', row.id, { projectId: v.projectId, audience: v.audience });
      return { ...row, replayed: false };
    });
  },
  async change(
    ctx: TenantContext,
    projectId: string,
    releaseId: string,
    decision: 'approved' | 'rejected' | 'revoked',
  ) {
    return withTransaction(ctx, async (db) => {
      // Revocation must work even when sharing was paused. No data returned.
      if (decision === 'revoked') await projectImpactAccess(db, ctx, projectId, true);
      else await requireSharing(db, ctx, projectId, true);
      const {
        rows: [row],
      } = await db.query<{ status: string; created_by: string; expired: boolean }>(
        'SELECT status,created_by,expires_at<=now() AS expired FROM project_impact_releases WHERE group_id=$1 AND project_id=$2 AND id=$3',
        [ctx.groupId, projectId, releaseId],
      );
      if (!row) throw new NotFoundError('Release');
      if (row.status === decision) return { id: releaseId, status: decision, replayed: true };
      if (decision === 'revoked' ? row.status !== 'approved' : row.status !== 'pending' || row.expired)
        throw new ConflictError('This snapshot cannot make that transition.');
      if (decision !== 'revoked' && row.created_by === ctx.userId)
        throw new ForbiddenError('Another active officer must review the release.');
      const result = await db.query(
        decision === 'revoked'
          ? "UPDATE project_impact_releases SET status='revoked',revoked_by=$4,revoked_at=now() WHERE group_id=$1 AND project_id=$2 AND id=$3 AND status='approved' RETURNING id"
          : "UPDATE project_impact_releases SET status=$5,reviewed_by=$4,reviewed_at=now() WHERE group_id=$1 AND project_id=$2 AND id=$3 AND status='pending' AND expires_at>now() RETURNING id",
        decision === 'revoked'
          ? [ctx.groupId, projectId, releaseId, ctx.userId]
          : [ctx.groupId, projectId, releaseId, ctx.userId, decision],
      );
      if (!result.rowCount) throw new ConflictError('Snapshot changed; refresh.');
      await auditProjectImpact(db, ctx, 'release_' + decision, releaseId, { projectId });
      return { id: releaseId, status: decision, replayed: false };
    });
  },
};
