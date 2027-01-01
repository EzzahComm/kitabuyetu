import type { NextRequest } from 'next/server';
import { withSuperAdminRole, type BackofficeContext } from '@/lib/auth/middleware';
import type { TenantContext } from '@/lib/db';
import { externalSiteHostnames } from '@/lib/enterprise-external-site';
import { canManagePlatformDomain } from '@/lib/enterprise-host';
import { assertEnterpriseCoverage } from '@/lib/services/enterprise-billing.service';
import { changeDomain, domainActionSchema, domainSettings } from '@/lib/services/enterprise-domains';
import { ForbiddenError } from '@/lib/utils/errors';
import { badRequest, ok } from '@/lib/utils/response';

type RouteParams = { params: Promise<{ id: string }> };

async function domainContext(auth: BackofficeContext, { params }: RouteParams): Promise<TenantContext> {
  const { id } = await params;
  if (
    (!canManagePlatformDomain(id) && !externalSiteHostnames(id).length) ||
    (auth.organizationLocked && auth.organizationId !== id)
  )
    throw new ForbiddenError('Platform domain management is unavailable for this organization.');
  await assertEnterpriseCoverage(id);
  return { userId: auth.userId, role: auth.platformRole, groupId: '', organizationId: id };
}

export function GET(req: NextRequest, params: RouteParams) {
  return withSuperAdminRole(req, async (auth) => ok(await domainSettings(await domainContext(auth, params))));
}

export function POST(req: NextRequest, params: RouteParams) {
  return withSuperAdminRole(req, async (auth) => {
    const ctx = await domainContext(auth, params);
    const input = domainActionSchema.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Invalid domain request.');
    // Existing managed-domain workflow remains unchanged. The service enforces
    // exact external hostname pins under the same transaction lock as mutation.
    const allowed = canManagePlatformDomain(ctx.organizationId!)
      ? undefined
      : externalSiteHostnames(ctx.organizationId!);
    return ok(await changeDomain(ctx, input.data, allowed));
  });
}
