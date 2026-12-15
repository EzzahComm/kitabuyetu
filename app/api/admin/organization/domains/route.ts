import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { ok, badRequest } from '@/lib/utils/response';
import { changeDomain, domainActionSchema, domainSettings } from '@/lib/services/enterprise-domains';
export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => ok(await domainSettings(ctx)));
}
export function POST(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => {
    const input = domainActionSchema.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Invalid domain request.');
    return ok(await changeDomain(ctx, input.data));
  });
}
