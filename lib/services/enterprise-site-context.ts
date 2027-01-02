import type { BackofficeContext } from '@/lib/auth/middleware';
import { externalSiteHostnames } from '@/lib/enterprise-external-site';
import { assertEnterpriseCoverage } from '@/lib/services/enterprise-billing.service';
import { ForbiddenError } from '@/lib/utils/errors';
export type RouteParams = { params: Promise<{ id: string }> };
export async function context(auth: BackofficeContext, { params }: RouteParams) {
  const { id } = await params;
  if (!externalSiteHostnames(id).length || (auth.organizationLocked && auth.organizationId !== id))
    throw new ForbiddenError('External website management is unavailable for this organization.');
  await assertEnterpriseCoverage(id);
  return { userId: auth.userId, role: auth.platformRole, groupId: '', organizationId: id };
}
