import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { hasPermission, requirePermission } from '@/lib/auth/permissions';
import { ok } from '@/lib/utils/response';
import { applyUpdate, updates } from '@/lib/services/welfare-updates';
import { updateAction } from '@/lib/welfare/updates';

export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(1000000)
      .parse(req.nextUrl.searchParams.get('page') ?? 1);
    return ok(await updates(auth, hasPermission(auth, 'welfare.manage'), page));
  });
}
export function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const data = updateAction.parse(await req.json());
    if (data.action !== 'read') requirePermission(auth, 'welfare.manage');
    return ok(await applyUpdate(auth, data));
  });
}
