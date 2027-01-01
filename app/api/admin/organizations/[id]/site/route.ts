import type { NextRequest } from 'next/server';
import { withSuperAdminRole, type BackofficeContext } from '@/lib/auth/middleware';
import { externalSiteHostnames } from '@/lib/enterprise-external-site';
import { siteChange } from '@/lib/enterprise-site';
import { siteSettings } from '@/lib/services/enterprise-sites';
import { assertEnterpriseCoverage } from '@/lib/services/enterprise-billing.service';
import { ForbiddenError } from '@/lib/utils/errors';
import { badRequest, ok } from '@/lib/utils/response';

type RouteParams = { params: Promise<{ id: string }> };
async function context(auth: BackofficeContext, { params }: RouteParams) {
  const { id } = await params;
  if (!externalSiteHostnames(id).length || (auth.organizationLocked && auth.organizationId !== id))
    throw new ForbiddenError('External website management is unavailable for this organization.');
  await assertEnterpriseCoverage(id);
  return { userId: auth.userId, role: auth.platformRole, groupId: '', organizationId: id };
}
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
