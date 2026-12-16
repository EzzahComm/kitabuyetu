import { withDb, type TenantContext } from '@/lib/db';
import { ConflictError, ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { assertWhiteLabelAccess } from './organization-plan.service';
import { campaignsService } from './campaigns.service';
import { type SiteState, type siteChange } from '@/lib/enterprise-site';
import type { z } from 'zod';

export async function siteSettings(ctx: TenantContext, input?: z.infer<typeof siteChange>): Promise<SiteState> {
  const id = ctx.organizationId;
  if (!id || !['organization_coordinator', 'super_admin'].includes(ctx.role) || (input && id !== input.organizationId))
    throw new ForbiddenError();
  return withDb(ctx, async (db) => {
    await assertWhiteLabelAccess(db, id);
    const projection =
      'organization_id AS "organizationId", revision,draft,published,published IS NOT NULL AS live,draft IS DISTINCT FROM published AS changed,updated_at AS "updatedAt"';
    if (!input)
      return (
        (await db.query<SiteState>(`SELECT ${projection} FROM enterprise_sites WHERE organization_id=$1`, [id]))
          .rows[0] ?? {
          organizationId: id,
          revision: 0,
          draft: null,
          live: false,
          published: null,
          changed: false,
          updatedAt: null,
        }
      );
    if (
      input.action === 'publish' &&
      input.site.campaign &&
      !(await campaignsService.getPublicCampaignBySlug(input.site.campaign))
    )
      throw new ValidationError('Choose a campaign accepting donations.');
    const draft = input.action === 'unpublish' ? null : JSON.stringify(input.site);
    // Conditional writes protect concurrent editors, including the first save.
    const result =
      input.revision === 0 && draft
        ? await db.query<SiteState>(
            `INSERT INTO enterprise_sites(organization_id,revision,draft,published)
 VALUES ($1,1,$2,CASE WHEN $3 THEN $2::jsonb END) ON CONFLICT DO NOTHING RETURNING ${projection}`,
            [id, draft, input.action === 'publish'],
          )
        : await db.query<SiteState>(
            `UPDATE enterprise_sites SET updated_at=now(),revision=revision+1,draft=coalesce($3::jsonb,draft),
 published=CASE $4 WHEN 'publish' THEN $3::jsonb WHEN 'unpublish' THEN NULL ELSE published END
 WHERE organization_id=$1 AND revision=$2 RETURNING ${projection}`,
            [id, input.revision, draft, input.action],
          );
    if (!result.rowCount) throw new ConflictError('Website changed. Reload before editing again.');
    await db.query(
      `INSERT INTO audit_logs(organization_id,actor_id,action,resource_type,resource_id,new_values)
 VALUES ($1,$2,$3,'organization',$1,$4)`,
      [id, ctx.userId, 'organization.site.' + input.action, JSON.stringify({ revision: result.rows[0].revision })],
    );
    return result.rows[0];
  });
}
