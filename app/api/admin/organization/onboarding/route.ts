import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { getCustomerHealth } from '@/lib/services/customer-health';
import { ok, badRequest } from '@/lib/utils/response';

export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.dashboard.view', async (auth) => {
    if (!auth.organizationId) return badRequest('Organization context required');
    if (process.env.CUSTOMER_HEALTH_ENABLED !== 'true') return ok({ setup: null });
    const data = await getCustomerHealth(auth.organizationId);
    return ok({ setup: data ? { steps: data.steps, progress: data.progress } : null });
  });
}
