import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { withIdempotencyKey } from '@/lib/utils/idempotency';
import { collect } from '@/lib/services/welfare-operations.service';
import { ok } from '@/lib/utils/response';
import { collectionMode } from '@/lib/services/welfare-pilot';
export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', async (auth) => ok({ mode: collectionMode(auth.groupId) }));
}
export async function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', (auth) =>
    withIdempotencyKey(req, auth.userId, 'welfare-' + auth.groupId, async () => {
      const input = z
        .object({ schemeId: z.string().uuid().optional(), amount: z.number().int().min(1).max(250000) })
        .strict()
        .parse(await req.json());
      return ok(await collect(auth, input.amount, input.schemeId));
    }),
  );
}
