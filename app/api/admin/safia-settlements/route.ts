import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { ForbiddenError } from '@/lib/utils/errors';
import { ok } from '@/lib/utils/response';
import { decision, decideSettlement, settlementList } from '@/lib/services/safia-settlements';
function handle(req: NextRequest) {
  return withSuperAdminRole(req, async (auth) => {
    if (auth.organizationLocked) throw new ForbiddenError('Platform access required');
    if (req.method === 'POST') await decideSettlement(auth.userId, decision.parse(await req.json()));
    return ok(await settlementList(auth.userId));
  });
}
export const GET = handle;
export const POST = handle;
