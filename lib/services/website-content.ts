import { withAdminDb, withDb, type TenantContext } from '@/lib/db';
import type { PoolClient } from 'pg';
import { websites, changeSchema, type WebsiteState } from '@/lib/website-content';
import { badRequest, errorResponse, ok } from '@/lib/utils/response';
import { ForbiddenError } from '@/lib/utils/errors';
import { assertWhiteLabelAccess } from './organization-plan.service';

const columns = 'hostname,revision,draft,published,previous is not null as "hasPrevious",published_at as "publishedAt"';
const names = Object.values(websites).map((w) => w.hostname);

export async function editWebsite(req: Request, actor: string, tenant?: TenantContext) {
  const org = tenant?.organizationId;
  if (tenant && (!org || tenant.role !== 'organization_coordinator')) throw new ForbiddenError();
  const input = req.method === 'POST' ? changeSchema.safeParse(await req.json().catch(() => null)) : null;
  if (input && !input.success) return badRequest('Check the website text and colour.');
  async function run(db: PoolClient) {
    if (org) await assertWhiteLabelAccess(db, org);
    if (input?.success) {
      const { site, revision, action, content } = input.data;
      const hostname = websites[site].hostname;
      const update = await db.query(
        `update public.managed_websites set
 revision=revision+1,
 draft=case when $4='restore' then previous else $5::jsonb end,
 previous=case when $4='save' then previous else published end,
 published=case when $4='restore' then previous when $4='publish' then $5::jsonb else published end,
 published_at=case when $4='save' then published_at else now() end
 where hostname=$1 and revision=$2 and ($3::uuid is null or organization_id=$3)
 and ($4<>'restore' or previous is not null) returning revision`,
        [hostname, revision, org ?? null, action, JSON.stringify(content)],
      );
      if (!update.rowCount)
        return errorResponse('The site changed or is unavailable. Reload before editing.', 'WEBSITE_CONFLICT', 409);
      await db.query('insert into public.website_edits(hostname,revision,actor_id,action) values ($1,$2,$3,$4)', [
        hostname,
        revision + 1,
        actor,
        action,
      ]);
    }
    const result = await db.query<WebsiteState>(
      `select ${columns} from public.managed_websites where hostname=any($1::text[]) and ($2::uuid is null or organization_id=$2) order by hostname`,
      [names, org ?? null],
    );
    const response = ok(result.rows);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  return tenant ? withDb(tenant, run) : withAdminDb(run);
}
