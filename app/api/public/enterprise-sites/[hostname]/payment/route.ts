import { z } from 'zod';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { shopBase, shopOwner, shopHost } from '@/lib/enterprise-shop';
import { shopPaymentsEnabled } from '@/lib/shop-payment';
import { publicEntry } from '@/lib/services/enterprise-domains';
import { shopCheckout } from '@/lib/services/shop-payments';

const headers = {
  'Access-Control-Allow-Origin': shopBase,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  Vary: 'Origin',
};
const schema = z.strictObject({
  key: z.uuid(),
  phone: z
    .string()
    .trim()
    .regex(/^(?:0|\+?254)[17]\d{8}$/),
  action: z.enum(['check', 'pay']),
});
export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}
export async function POST(req: Request, { params }: { params: Promise<{ hostname: string }> }) {
  const { hostname } = await params;
  const fail = (status: number) =>
    Response.json({ error: 'Payment unavailable. Check your link and order phone number.' }, { status, headers });
  if (
    hostname !== shopHost ||
    externalSiteOrganization(hostname) !== shopOwner ||
    req.headers.get('origin') !== shopBase
  )
    return fail(403);
  if (req.headers.get('content-type') !== 'application/json' || Number(req.headers.get('content-length')) > 1024)
    return fail(400);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(400);
  if (!shopPaymentsEnabled()) return fail(503);
  try {
    if (!(await publicEntry(hostname, shopOwner))?.site) return fail(404);
    const { key, phone, action } = parsed.data;
    const result = await shopCheckout(key, phone, action === 'pay');
    return result ? Response.json(result, { headers }) : fail(404);
  } catch {
    return fail(503);
  }
}
