import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { notFound, ok } from '@/lib/utils/response';
import { enterpriseExceptions } from '@/lib/services/enterprise-reconciliation';
import { lifecycleEnabled } from '@/lib/services/enterprise-period';

export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withSuperAdminRole(req, async (auth) => {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success || (auth.organizationLocked && auth.organizationId !== id))
      return notFound();
    return ok({ exceptions: lifecycleEnabled() ? await enterpriseExceptions(id) : [] });
  });
}
