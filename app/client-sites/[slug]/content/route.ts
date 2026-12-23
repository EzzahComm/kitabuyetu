import { publicGroupWebsite } from '@/lib/services/group-websites';
import { websiteSlug } from '@/lib/group-website';
const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = websiteSlug.safeParse((await params).slug);
  const entry = slug.success ? await publicGroupWebsite(slug.data) : null;
  if (!entry) return Response.json({ error: 'Website unavailable' }, { status: 404, headers });
  return Response.json({ name: entry.name, site: entry.site }, { headers });
}
