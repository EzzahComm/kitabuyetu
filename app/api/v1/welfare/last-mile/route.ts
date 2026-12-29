export const dynamic = 'force-dynamic';

import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { lastMileService } from '@/lib/services/last-mile.service';
import { SaveLastMileNominationSchema } from '@/lib/welfare/last-mile';
import { ok } from '@/lib/utils/response';

export async function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', async ({ userId, groupId, role }) => {
    const ctx = { userId, groupId, role };
    const response = ok(await lastMileService.get(ctx));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}

export async function PUT(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', async ({ userId, groupId, role }) => {
    const ctx = { userId, groupId, role };
    const input = SaveLastMileNominationSchema.parse(await req.json());
    return ok(await lastMileService.save(ctx, input));
  });
}
