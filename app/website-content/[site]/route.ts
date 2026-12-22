import { withAdminDb } from '@/lib/db';
import { websites } from '@/lib/website-content';
export async function GET(_req: Request, { params }: { params: Promise<{ site: string }> }) {
  const { site } = await params;
  if (site !== 'rotary' && site !== 'subira') return new Response(null, { status: 404 });
  const { hostname } = websites[site];
  const data = await withAdminDb(
    async (db) =>
      (await db.query('select published from public.managed_websites where hostname=$1', [hostname])).rows[0]
        ?.published,
  );
  return Response.json(data ?? {}, {
    headers: {
      'Access-Control-Allow-Origin': 'https://' + hostname,
      'Cache-Control': 'public, max-age=30, s-maxage=30, stale-if-error=86400',
    },
  });
}
