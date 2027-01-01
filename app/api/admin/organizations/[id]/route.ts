import { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withPlatformRole } from '@/lib/auth/middleware';
import { externalSiteHostnames } from '@/lib/enterprise-external-site';
import { canManagePlatformDomain } from '@/lib/enterprise-host';
import { ok, badRequest, notFound } from '@/lib/utils/response';
import { getOrganizationDetail, setOrganizationActive } from '@/lib/services/admin-organizations.service';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withPlatformRole(req, ['super_admin', 'support'], async (auth) => {
    const { id } = await params;
    const org = await getOrganizationDetail(id);
    if (!org) return notFound('Organization not found');
    const authorized = auth.platformRole === 'super_admin' && (!auth.organizationLocked || auth.organizationId === id);
    const externalHosts = authorized ? externalSiteHostnames(id) : [];
    return ok({
      ...org,
      canManageExternalSite: externalHosts.length > 0,
      canEditStaff: auth.platformRole === 'super_admin',
      canManageDomain:
        auth.platformRole === 'super_admin' &&
        (!auth.organizationLocked || auth.organizationId === id) &&
        (canManagePlatformDomain(id) || externalHosts.length > 0),
    });
  });
}

const actionSchema = z.object({
  action: z.enum(['activate', 'deactivate']),
});

export function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withPlatformRole(req, 'super_admin', async () => {
    const { id } = await params;
    const body = await req.json();
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error.errors[0].message);

    const result = await setOrganizationActive(id, parsed.data.action === 'activate');
    return ok(result);
  });
}
