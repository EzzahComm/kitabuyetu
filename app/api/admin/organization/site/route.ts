import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { ok, badRequest } from '@/lib/utils/response';
import { siteSettings } from '@/lib/services/enterprise-sites';
import { siteChange } from '@/lib/enterprise-site';
export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => ok(await siteSettings(ctx)));
}
export function POST(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => {
    const input = siteChange.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Check the headline, campaign slug, event dates and HTTPS links.');
    return ok(await siteSettings(ctx, input.data));
  });
}
