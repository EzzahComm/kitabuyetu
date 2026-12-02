import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { documentHistory } from '@/lib/billing/history-route';
import { badRequest } from '@/lib/utils/response';

function handle(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.plan.view', async (ctx) => {
    if (!ctx.organizationId) return badRequest('Select an organization.');
    return documentHistory(req, { kind: 'enterprise', id: ctx.organizationId });
  });
}
export { handle as GET, handle as POST };
