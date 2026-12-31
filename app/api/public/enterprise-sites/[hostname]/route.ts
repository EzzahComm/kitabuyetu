import { NextResponse } from 'next/server';
import { externalSiteCorsOrigin, externalSiteOrganization } from '@/lib/enterprise-external-site';
import { publicEntry } from '@/lib/services/enterprise-domains';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin',
};

// The standard proxy already rate-limits this anonymous API. The exact verified
// public website may read its own published feed directly without credentials.
export async function GET(request: Request, { params }: { params: Promise<{ hostname: string }> }) {
  const { hostname } = await params;
  const organizationId = externalSiteOrganization(hostname);
  if (!organizationId) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
  const entry = await publicEntry(hostname, organizationId);
  if (!entry?.site) return NextResponse.json({ error: 'Not found' }, { status: 404, headers });
  // publicEntry checks active billing, ownership and expiry, validates the published
  // schema, removes closed campaigns and strips embargoed event links. Never spread
  // the database record or return organization identifiers or CMS drafts here.
  const origin = externalSiteCorsOrigin(hostname, request.headers.get('origin'));
  return NextResponse.json(
    { hostname, brand: { name: entry.brand.name }, site: entry.site },
    { headers: origin ? { ...headers, 'Access-Control-Allow-Origin': origin } : headers },
  );
}
