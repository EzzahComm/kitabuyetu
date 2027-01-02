import { withAdminDb } from '@/lib/db';
import { publicEntry } from '@/lib/services/enterprise-domains';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { requestSchema, quote, shopHost, shopBase, shopOwner } from '@/lib/enterprise-shop';
import { siteSchema } from '@/lib/enterprise-site';
import { ConflictError } from '@/lib/utils/errors';

const headers = {
  'Access-Control-Allow-Origin': shopBase,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  Vary: 'Origin',
};
export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}
export async function POST(req: Request, { params }: { params: Promise<{ hostname: string }> }) {
  const { hostname } = await params;
  const fail = (error: string, status = 400) => Response.json({ error }, { headers, status });
  if (
    hostname !== shopHost ||
    externalSiteOrganization(hostname) !== shopOwner ||
    req.headers.get('origin') !== shopBase
  )
    return fail('Shop unavailable', 403);
  if (req.headers.get('content-type') !== 'application/json' || Number(req.headers.get('content-length')) > 12000)
    return fail('Invalid request');
  const input = requestSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return fail('Check quantities and include the country code on your phone number.');
  const { contact, notes, requestId, channel, items } = input.data;
  try {
    if (!(await publicEntry(hostname, shopOwner))?.site) return fail('Shop unavailable', 404);
    return await withAdminDb(async (db) => {
      const {
        rows: [site],
      } = await db.query('select published from enterprise_sites where organization_id=$1 for update', [shopOwner]);
      const existing = await db.query(
        'select id from enterprise_shop_orders where organization_id=$1 and request_id=$2',
        [shopOwner, requestId],
      );
      if (existing.rowCount) return Response.json({ id: existing.rows[0].id }, { headers });
      const snapshot = siteSchema.safeParse(site?.published);
      if (!snapshot.success) return fail('Shop unavailable', 404);
      const order = quote(snapshot.data, items);
      const limit = await db.query(
        "select count(*) as total,count(*) filter(where contact=$2) as customer from enterprise_shop_orders where organization_id=$1 and created_at>now()-interval '1 hour'",
        [shopOwner, contact],
      );
      if (+limit.rows[0].customer >= 5 || +limit.rows[0].total >= 100) return fail('Please try again later.', 429);
      const result = await db.query(
        'insert into enterprise_shop_orders(organization_id,request_id,contact,notes,channel,items) values($1,$2,$3,$4,$5,$6) returning id',
        [shopOwner, requestId, contact, notes, channel, JSON.stringify(order)],
      );
      return Response.json({ id: result.rows[0].id }, { headers, status: 201 });
    });
  } catch (e) {
    return e instanceof ConflictError
      ? fail(e.message, 409)
      : fail('Order service unavailable. Retry this request.', 503);
  }
}
