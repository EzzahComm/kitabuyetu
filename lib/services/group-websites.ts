import { withDb, withAdminDb, type TenantContext } from '@/lib/db';
import { ForbiddenError, ConflictError, ValidationError, NotFoundError } from '@/lib/utils/errors';
import { type GroupWebsite, type groupWebsiteChange, type websiteProvision } from '@/lib/group-website';
import { siteSchema } from '@/lib/enterprise-site';
import { campaignsService } from './campaigns.service';
import type { z } from 'zod';

export async function groupWebsite(ctx: TenantContext, input?: z.infer<typeof groupWebsiteChange>) {
  const { groupId, userId } = ctx;
  return withDb(ctx, async (db) => {
    const row = (
      await db.query<GroupWebsite & { owner: boolean }>(
        `SELECT w.group_id AS "organizationId",w.slug,w.linked_url AS "linkedUrl",
 w.revision,w.draft,w.published,w.published IS NOT NULL AS live,w.draft IS DISTINCT FROM w.published AS changed,
 w.updated_at AS "updatedAt",gm.role='chairperson' AS owner,
 CASE WHEN gm.role='chairperson' THEN 'administrator' ELSE staff.role END AS role
 FROM group_websites w JOIN groups g ON g.id=w.group_id AND g.is_active
 JOIN group_members gm ON gm.group_id=w.group_id AND gm.member_id=$2 AND gm.is_active AND gm.status='active'
 JOIN members m ON m.id=gm.member_id AND m.is_active
 LEFT JOIN group_website_staff staff ON staff.group_id=w.group_id AND staff.member_id=$2
 WHERE w.group_id=$1 AND w.enabled FOR UPDATE OF w`,
        [groupId, userId],
      )
    ).rows[0];
    if (!row?.role) throw new NotFoundError('Website CMS');
    const { owner, ...site } = row;
    if (input) {
      if ('groupId' in input && input.groupId !== groupId) throw new ForbiddenError();
      if (input.action === 'staff') {
        if (!owner) throw new ForbiddenError();
        if (!input.role)
          await db.query('DELETE FROM group_website_staff WHERE group_id=$1 AND member_id=$2', [
            groupId,
            input.memberId,
          ]);
        else {
          const result = await db.query(
            `INSERT INTO group_website_staff(group_id,member_id,role)
    SELECT gm.group_id,m.id,$3 FROM group_members gm JOIN members m ON m.id=gm.member_id AND m.is_active
    WHERE gm.group_id=$1 AND m.id=$2 AND gm.status='active' AND gm.is_active AND gm.role<>'chairperson'
    ON CONFLICT (group_id,member_id) DO UPDATE SET role=excluded.role`,
            [groupId, input.memberId, input.role],
          );
          if (!result.rowCount) throw new ValidationError('Choose an active group member.');
        }
      } else if (input.action === 'order') {
        if (!['administrator', 'store_manager'].includes(site.role)) throw new ForbiddenError();
        await db.query(
          `INSERT INTO group_website_orders(group_id,reference,item,status) VALUES ($1,$2,$3,$4)
   ON CONFLICT (group_id,reference) DO UPDATE SET item=excluded.item,status=excluded.status,updated_at=now()`,
          [groupId, input.reference, input.item, input.status],
        );
      } else {
        if (
          input.organizationId !== groupId ||
          site.role === 'analyst' ||
          (input.action !== 'save' && site.role !== 'administrator')
        )
          throw new ForbiddenError();
        if (input.revision !== site.revision) throw new ConflictError('Website changed. Reload before editing again.');
        if (input.action === 'save' && site.role !== 'administrator') {
          if (!site.draft) throw new ValidationError('A website administrator must create the first draft.');
          const draft = site.draft;
          input = {
            ...input,
            site:
              site.role === 'editor'
                ? { ...input.site, products: draft.products, whatsapp: draft.whatsapp }
                : { ...draft, products: input.site.products, whatsapp: input.site.whatsapp },
          };
        }
        if (
          input.action === 'publish' &&
          input.site.campaign &&
          !(await campaignsService.getPublicCampaignBySlug(input.site.campaign))
        )
          throw new ValidationError('Choose a campaign accepting donations.');
        const draft = input.action === 'unpublish' ? null : input.site;
        Object.assign(
          site,
          (
            await db.query(
              `UPDATE group_websites SET revision=revision+1,updated_at=now(),draft=coalesce($2::jsonb,draft),
    published=CASE $3 WHEN 'publish' THEN $2::jsonb WHEN 'unpublish' THEN NULL ELSE published END WHERE group_id=$1
    RETURNING revision,draft,published,published IS NOT NULL AS live,draft IS DISTINCT FROM published AS changed,updated_at AS "updatedAt"`,
              [groupId, draft ? JSON.stringify(draft) : null, input.action],
            )
          ).rows[0],
        );
      }
      await db.query(
        `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id)
  VALUES ($1,$2,$3,'group_website',$1)`,
        [groupId, userId, 'website.' + input.action],
      );
    }
    const views = (
      await db.query<{ views: number }>(
        `SELECT coalesce(sum(views),0)::int AS views FROM group_website_views
 WHERE group_id=$1 AND day >= (now() AT TIME ZONE 'UTC')::date-29`,
        [groupId],
      )
    ).rows[0].views;
    const staff = owner
      ? (
          await db.query<GroupWebsite['staff'][number]>(
            `SELECT m.id,concat_ws(' ',m.first_name,m.last_name) AS name,s.role
 FROM group_members gm JOIN members m ON m.id=gm.member_id AND m.is_active
 LEFT JOIN group_website_staff s ON s.group_id=gm.group_id AND s.member_id=m.id
 WHERE gm.group_id=$1 AND gm.is_active AND gm.status='active' AND gm.role<>'chairperson' ORDER BY name`,
            [groupId],
          )
        ).rows
      : [];
    const orders = ['administrator', 'store_manager'].includes(site.role)
      ? (
          await db.query<GroupWebsite['orders'][number]>(
            `SELECT reference,item,status FROM group_website_orders
 WHERE group_id=$1 ORDER BY updated_at DESC,reference LIMIT 100`,
            [groupId],
          )
        ).rows
      : [];
    return { ...site, draft: site.role === 'analyst' ? null : site.draft, views, staff, orders };
  });
}

export async function provisionWebsite(groupId: string, actor: string, input: z.infer<typeof websiteProvision>) {
  try {
    await withAdminDb(async (db) => {
      const result = await db.query(
        `INSERT INTO group_websites(group_id,slug,linked_url,enabled)
 SELECT id,$2,$3,$4 FROM groups WHERE id=$1 AND is_active
 ON CONFLICT (group_id) DO UPDATE SET slug=excluded.slug,linked_url=excluded.linked_url,enabled=excluded.enabled`,
        [groupId, input.slug, input.linkedUrl, input.enabled],
      );
      if (!result.rowCount) throw new NotFoundError('Active group');
      await db.query(
        `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
 VALUES ($1,$2,'website.provision','group_website',$1,$3)`,
        [groupId, actor, JSON.stringify(input)],
      );
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new ConflictError('This website slug is already in use.');
    throw error;
  }
}

export async function publicGroupWebsite(slug: string) {
  return withAdminDb(async (db) => {
    const row = (
      await db.query<{ id: string; name: string; published: unknown }>(
        `SELECT w.group_id AS id,g.name,w.published
 FROM group_websites w JOIN groups g ON g.id=w.group_id AND g.is_active WHERE w.slug=$1 AND w.enabled AND w.published IS NOT NULL`,
        [slug],
      )
    ).rows[0];
    if (!row) return null;
    const parsed = siteSchema.safeParse(row.published);
    if (!parsed.success) return null;
    const site = parsed.data;
    const now = Date.now();
    for (const event of site.events) {
      if (Date.parse(event.end) <= now) event.url = '';
      else event.replay = '';
    }
    if (site.campaign && !(await campaignsService.getPublicCampaignBySlug(site.campaign))) site.campaign = '';
    return { id: row.id, name: row.name, site, now };
  });
}

export async function recordWebsiteView(id: string) {
  await withAdminDb((db) =>
    db.query(
      `INSERT INTO group_website_views(group_id,day,views) VALUES ($1,(now() AT TIME ZONE 'UTC')::date,1)
 ON CONFLICT (group_id,day) DO UPDATE SET views=group_website_views.views+1`,
      [id],
    ),
  );
}
