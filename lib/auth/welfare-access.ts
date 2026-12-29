import type { NextRequest } from 'next/server';
import type { AuthContext } from '@/types/api.types';
import { withAuth } from './middleware';
import { requirePermission } from './permissions';
import { withDb } from '@/lib/db';
import { assertActiveMembership, assertAuthFresh } from '@/lib/services/membership-guard';
import { featureFlagsService } from '@/lib/services/feature-flags.service';

export function withWelfareAccess(
  req: NextRequest,
  permission: string,
  handler: (auth: AuthContext) => Promise<Response>,
) {
  return withAuth(req, async (auth) => {
    const current = { ...auth, permissions: await assertAuthFresh(auth) };
    requirePermission(current, permission);
    await withDb(current, (client) => assertActiveMembership(client, current.groupId, current.userId));
    await featureFlagsService.assertEnabled(current, 'welfare_module');
    const result = await handler(current);
    result.headers.set('Cache-Control', 'private, no-store');
    return result;
  });
}
