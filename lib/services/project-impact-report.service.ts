import type { PoolClient } from 'pg';
import { withDb, type TenantContext } from '@/lib/db';
import type { ImpactIndicator } from '@/lib/groups/project-impact';
import {
  buildImpactReport,
  ImpactReportRangeSchema,
  IMPACT_MAX_REPORT_ROWS,
  type ImpactReportRange,
  type ReportObservation,
} from '@/lib/groups/project-impact-report';
import { ValidationError } from '@/lib/utils/errors';
import { projectImpactAccess } from './project-impact.service';

export async function loadImpactReport(
  db: PoolClient,
  ctx: TenantContext,
  projectId: string,
  range: ImpactReportRange,
  lock = false,
) {
  const { from, to } = ImpactReportRangeSchema.parse(range);
  const project = await projectImpactAccess(db, ctx, projectId, lock);
  // Fetch definitions and approved rows under one statement snapshot. This
  // avoids a concurrent new definition/import producing an inconsistent view.
  // Fully contained periods only; partial periods cannot be prorated.
  const {
    rows: [result],
  } = await db.query<{ indicators: ImpactIndicator[]; observations: ReportObservation[] }>(
    `WITH definitions AS (
      SELECT id,code,version,name,definition,unit,cadence,aggregation,target::text AS target,owner_label AS "ownerLabel"
      FROM project_impact_indicators WHERE group_id=$1 AND project_id=$2 ORDER BY code,version
    ), observations AS (
      SELECT v.indicator_id AS "indicatorId",v.period_start::text AS "periodStart",v.period_end::text AS "periodEnd",
        v.observed_value::text AS value,b.reviewed_at::text AS "reviewedAt"
      FROM project_impact_values v JOIN project_impact_imports b
        ON (b.group_id,b.project_id,b.id)=(v.group_id,v.project_id,v.import_id)
      WHERE v.group_id=$1 AND v.project_id=$2 AND b.status='approved'
        AND v.period_start >= $3::date AND v.period_end <= $4::date
      ORDER BY v.indicator_id,v.period_start,v.period_end,v.id LIMIT $5
    )
    SELECT COALESCE((SELECT jsonb_agg(d ORDER BY d.code,d.version) FROM definitions d),'[]'::jsonb) AS indicators,
      COALESCE((SELECT jsonb_agg(o ORDER BY o."indicatorId",o."periodStart",o."periodEnd") FROM observations o),'[]'::jsonb) AS observations`,
    [ctx.groupId, projectId, from, to, IMPACT_MAX_REPORT_ROWS + 1],
  );
  if (result.observations.length > IMPACT_MAX_REPORT_ROWS)
    throw new ValidationError('Reporting window is too large. Choose a shorter period.');
  return buildImpactReport(project, { from, to }, result.indicators, result.observations, new Date().toISOString());
}
export function readImpactReport(ctx: TenantContext, projectId: string, range: ImpactReportRange) {
  return withDb(ctx, (db) => loadImpactReport(db, ctx, projectId, range));
}
