export const dynamic = 'force-dynamic';

import type { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { featureFlagsService } from '@/lib/services/feature-flags.service';
import { lastMileService } from '@/lib/services/last-mile.service';
import { SaveLastMileNominationSchema } from '@/lib/welfare/last-mile';
import { ok } from '@/lib/utils/response';

export async function GET(req: NextRequest) {
  return withPermission(req, 'welfare.request', async ({ userId, groupId, role }) => {
    const ctx = { userId, groupId, role };
    await featureFlagsService.assertEnabled(ctx, 'welfare_module');
    const response = ok(await lastMileService.get(ctx));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}

export async function PUT(req: NextRequest) {
  return withPermission(req, 'welfare.request', async ({ userId, groupId, role }) => {
    const ctx = { userId, groupId, role };
    await featureFlagsService.assertEnabled(ctx, 'welfare_module');
    const input = SaveLastMileNominationSchema.parse(await req.json());
    return ok(await lastMileService.save(ctx, input));
  });
}
