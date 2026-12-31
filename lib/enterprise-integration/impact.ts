import { withAdminDb } from '@/lib/db';
import { IMPACT_FLAG } from '@/lib/groups/project-impact';
import { ImpactReleasePayloadSchema } from '@/lib/groups/project-impact-report';
import { isFeatureEnabled } from '@/lib/services/feature-flags.service';
import { impactSharingEnabled } from '@/lib/services/project-impact-release.service';
import { ForbiddenError, NotFoundError } from '@/lib/utils/errors';
import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import type { EnterpriseIntegrationClient } from './config';

export async function readEnterpriseImpactRelease(
  client: EnterpriseIntegrationClient,
  groupId: string,
  projectId: string,
  releaseId: string,
) {
  if (
    !client.scopes.includes('impact.read') ||
    !client.products.includes('kitabu_yetu') ||
    !client.impactProjects?.some((p) => p.groupId === groupId && p.projectId === projectId)
  )
    throw new ForbiddenError('This integration lacks the project grant.');
  // Machine credentials don't impersonate an officer. As with existing partner
  // reads, the privileged connection is scoped to a live approved organization
  // link and this exact, independently approved, organization-specific release.
  return withAdminDb(async (db) => {
    if (
      !(await isFeatureEnabled(db, IMPACT_FLAG, { groupId }, { missing: false, onlyAppliesTo: 'group' })) ||
      !(await impactSharingEnabled(db, groupId))
    )
      throw new NotFoundError('Release');
    const {
      rows: [row],
    } = await db.query<{ id: string; payload: unknown; reviewed_at: string; expires_at: string }>(
      `SELECT r.id,r.payload,r.reviewed_at::text,r.expires_at::text
       FROM project_impact_releases r
       JOIN organization_group_access a ON a.organization_id=r.organization_id AND a.group_id=r.group_id AND a.is_active AND a.status='approved'
       JOIN organizations o ON o.id=a.organization_id AND o.is_active
       JOIN groups g ON g.id=r.group_id AND g.is_active AND g.status='active' AND g.suspended_at IS NULL
         AND (g.workspace_modules IS NULL OR 'projects'=ANY(g.workspace_modules))
       WHERE r.organization_id=$1 AND r.group_id=$2 AND r.project_id=$3 AND r.id=$4
         AND r.audience='partner' AND r.status='approved' AND r.expires_at>now()
         AND EXISTS(SELECT 1 FROM organization_subscriptions p WHERE p.organization_id=o.id AND p.status='active')
         AND EXISTS(SELECT 1 FROM subscriptions s WHERE s.group_id=r.group_id AND s.product='kitabu_yetu' AND s.status IN ('active','trial') AND ${inSubscriptionWindow})`,
      [client.organizationId, groupId, projectId, releaseId],
    );
    if (!row) throw new NotFoundError('Release');
    return {
      id: row.id,
      reviewedAt: new Date(row.reviewed_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      snapshot: ImpactReleasePayloadSchema.parse(row.payload),
    };
  });
}
