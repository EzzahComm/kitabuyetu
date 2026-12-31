import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { crmRead, crmAction } from '@/lib/enterprise-crm';
import { readEnterpriseCrm, writeEnterpriseCrm } from '@/lib/services/enterprise-crm.service';
import { ok, badRequest } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.crm.manage', async (ctx) => {
    const input = crmRead.safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!input.success) return badRequest('Check workspace, search and page.');
    return ok(await readEnterpriseCrm(ctx, input.data));
  });
}
export function POST(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.crm.manage', async (ctx) => {
    const input = crmAction.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Check contact or opportunity details.');
    return ok(await writeEnterpriseCrm(ctx, input.data));
  });
}
