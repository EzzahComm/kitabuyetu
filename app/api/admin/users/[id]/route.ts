import { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { ok, badRequest } from '@/lib/utils/response';
import { updatePlatformUserRole } from '@/lib/services/admin.service';
import { z } from 'zod/v3';

export const dynamic = 'force-dynamic';

const schema = z.object({
  platformRole: z.enum(['super_admin', 'ceo', 'support', 'organization_coordinator', 'member']),
});

export function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withSuperAdminRole(req, async ({ userId }) => {
    const { id } = await params;
    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error.errors[0].message);

    const result = await updatePlatformUserRole(id, parsed.data.platformRole, userId);
    return ok(result);
  });
}
