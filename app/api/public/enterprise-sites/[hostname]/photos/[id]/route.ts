import { withAdminDb } from '@/lib/db';
import { publicEntry } from '@/lib/services/enterprise-domains';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { photoBase, shopHost, shopOwner } from '@/lib/enterprise-shop';
import { z } from 'zod';
export async function GET(_: Request, { params }: { params: Promise<{ hostname: string; id: string }> }) {
  const { hostname, id } = await params;
  const missing = () => new Response(null, { status: 404 });
  if (!z.uuid().safeParse(id).success || hostname !== shopHost || externalSiteOrganization(hostname) !== shopOwner)
    return missing();
  const entry = await publicEntry(hostname, shopOwner);
  if (!entry?.site?.products?.some((p) => p.photo === photoBase + id)) return missing();
  const photo = await withAdminDb(
    async (db) =>
      (await db.query('select photo from enterprise_shop_photos where organization_id=$1 and id=$2', [shopOwner, id]))
        .rows[0]?.photo,
  );
  return photo
    ? new Response(new Uint8Array(photo), {
        headers: {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=60',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    : missing();
}
