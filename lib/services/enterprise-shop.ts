import { z } from 'zod';
import { withDb, type TenantContext } from '@/lib/db';
import { adjust, photoBase, shopOwner, shopHost, type Order } from '@/lib/enterprise-shop';
import { siteSchema } from '@/lib/enterprise-site';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { assertWhiteLabelAccess } from './organization-plan.service';
import { badRequest, ok } from '@/lib/utils/response';
import { ForbiddenError, ConflictError } from '@/lib/utils/errors';
const change = z.union([
  z.strictObject({ photo: z.string().max(2800000) }),
  z.strictObject({ id: z.uuid(), status: z.enum(['confirmed', 'fulfilled', 'cancelled']) }),
]);
export async function shopAdmin(req: Request, ctx: TenantContext) {
  const org = ctx.organizationId;
  if (
    org !== shopOwner ||
    externalSiteOrganization(shopHost) !== org ||
    !['super_admin', 'organization_coordinator'].includes(ctx.role)
  )
    throw new ForbiddenError();
  const input = req.method === 'POST' ? change.safeParse(await req.json().catch(() => null)).data : null;
  if (req.method === 'POST' && !input) return badRequest('Check the order or photo size.');
  return withDb(ctx, async (db) => {
    await assertWhiteLabelAccess(db, org);
    if (!input) {
      const before = new URL(req.url).searchParams.get('before');
      if (before && !z.uuid().safeParse(before).success) return badRequest('Incorrect cursor');
      const result = await db.query(
        `select id,status,contact,channel,notes,items,created_at from enterprise_shop_orders where organization_id=$1 and ($2::uuid is null or (created_at,id)<(select created_at,id from enterprise_shop_orders where organization_id=$1 and id=$2)) order by created_at desc,id desc limit 50`,
        [org, before],
      );
      return ok(result.rows);
    }
    if ('photo' in input) {
      const sharp = (await import('sharp')).default;
      let data: Buffer;
      try {
        const src = Buffer.from(input.photo, 'base64');
        if (!(
          src.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
          src.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
          (src.toString('ascii', 0, 4) === 'RIFF' && src.toString('ascii', 8, 12) === 'WEBP')
        ))
          return badRequest('Use a JPEG, PNG or WebP photo.');
        data = await sharp(src, { limitInputPixels: 24000000 })
          .rotate()
          .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
      } catch {
        return badRequest('Use a valid JPEG, PNG or WebP photo up to 24 megapixels.');
      }
      if (data.length > 524288) return badRequest('Choose a smaller photo.');
      const result = await db.query(
        "insert into enterprise_shop_photos(organization_id,photo) select $1,$2 where (select count(*) from enterprise_shop_photos where organization_id=$1 and created_at>now()-interval '1 day')<100 returning id",
        [org, data],
      );
      if (!result.rowCount) return badRequest('Daily upload limit reached.');
      return ok({ url: photoBase + result.rows[0].id });
    }
    const order = (
      await db.query<Order>('select * from enterprise_shop_orders where organization_id=$1 and id=$2 for update', [
        org,
        input.id,
      ])
    ).rows[0];
    if (
      !order ||
      !(
        (order.status === 'pending' && input.status !== 'fulfilled') ||
        (order.status === 'confirmed' && input.status !== 'confirmed')
      )
    )
      throw new ConflictError('Refresh orders to see the current status.');
    if (input.status === 'confirmed' || (order.status === 'confirmed' && input.status === 'cancelled')) {
      const row = (
        await db.query('select draft,published from enterprise_sites where organization_id=$1 for update', [org])
      ).rows[0];
      if (!row?.published) throw new ConflictError('Publish the catalogue first.');
      const update = (site: unknown) =>
        JSON.stringify(adjust(siteSchema.parse(site), order.items, input.status === 'cancelled'));
      await db.query(
        'update enterprise_sites set draft=$2,published=$3,revision=revision+1,updated_at=now() where organization_id=$1',
        [org, update(row.draft), update(row.published)],
      );
    }
    await db.query('update enterprise_shop_orders set status=$3,updated_at=now() where organization_id=$1 and id=$2', [
      org,
      input.id,
      input.status,
    ]);
    await db.query(
      "insert into audit_logs(organization_id,actor_id,action,resource_type,resource_id,new_values) values($1,$2,'organization.shop.order','organization',$1,$3)",
      [org, ctx.userId, JSON.stringify(input)],
    );
    return ok({ status: input.status });
  });
}
