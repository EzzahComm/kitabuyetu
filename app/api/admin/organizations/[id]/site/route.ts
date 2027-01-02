import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { siteChange } from '@/lib/enterprise-site';
import { siteSettings } from '@/lib/services/enterprise-sites';
import { badRequest, ok } from '@/lib/utils/response';

import { context, type RouteParams } from '@/lib/services/enterprise-site-context';
export function GET(req: NextRequest, params: RouteParams) {
  return withSuperAdminRole(req, async (auth) => ok(await siteSettings(await context(auth, params))));
}
export function POST(req: NextRequest, params: RouteParams) {
  return withSuperAdminRole(req, async (auth) => {
    const ctx = await context(auth, params);
    const input = siteChange.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Check the headline, campaign slug, event dates and HTTPS links.');
    return ok(await siteSettings(ctx, input.data));
  });
}
