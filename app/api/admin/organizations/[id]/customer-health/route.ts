import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withPlatformRole } from '@/lib/auth/middleware';
import { getCustomerHealth } from '@/lib/services/customer-health';
import { ok, notFound } from '@/lib/utils/response';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withPlatformRole(req, ['support', 'super_admin'], async (auth) => {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success || (auth.organizationLocked && auth.organizationId !== id))
      return notFound();
    return ok({ setup: process.env.CUSTOMER_HEALTH_ENABLED === 'true' ? await getCustomerHealth(id) : null });
  });
}
