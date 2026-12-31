import { NextResponse } from 'next/server';
import { externalSiteOrganization } from '@/lib/enterprise-external-site';
import { publicEntry } from '@/lib/services/enterprise-domains';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
};

// The standard proxy already rate-limits this anonymous API. No CORS header:
// independent sites use a fixed, same-origin reverse proxy to this endpoint.
export async function GET(_request: Request, { params }: { params: Promise<{ hostname: string }> }) {
  const { hostname } = await params;
  const organizationId = externalSiteOrganization(hostname);
  if (!organizationId) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
  const entry = await publicEntry(hostname, organizationId);
  if (!entry?.site) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
  // publicEntry checks active billing, ownership and expiry, validates the published
  // schema, removes closed campaigns and strips embargoed event links. Never spread
  // the database record or return organization identifiers or CMS drafts here.
  return NextResponse.json({ hostname, brand: { name: entry.brand.name }, site: entry.site }, { headers });
}
