import { hasPermission } from '@/lib/auth/permissions';
export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { welfareService, WelfareQuerySchema, CreateWelfareRequestSchema } from '@/lib/services/welfare.service';
import { ok, created } from '@/lib/utils/response';

export async function GET(req: NextRequest): Promise<Response> {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const params = WelfareQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
    const result = await welfareService.listRequests(ctx, params, hasPermission(auth, 'welfare.manage'));
    return ok(result);
  });
}

// Self-service: any member can request help (funeral/hospital/emergency) —
// welfare.request stays member-reachable, unlike welfare.manage below.
export async function POST(req: NextRequest): Promise<Response> {
  return withWelfareAccess(req, 'welfare.request', async (auth) => {
    const body = await req.json();
    const input = CreateWelfareRequestSchema.parse(body);
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
    const req_ = await welfareService.createRequest(ctx, input);
    return created(req_);
  });
}
