import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withMemberPayoutAccess } from '@/lib/auth/member-payout-access';
import { featureFlagsService } from '@/lib/services/feature-flags.service';
import { payout } from '@/lib/services/welfare-operations.service';
import { ok } from '@/lib/utils/response';
export async function POST(req: NextRequest) {
  return withMemberPayoutAccess(req, async (ctx) => {
    await featureFlagsService.assertEnabled(ctx, 'welfare_module');
    const input = z
      .object({
        id: z.string().uuid(),
        action: z.enum(['submit', 'approve', 'reject']),
        reason: z.string().trim().min(5).max(250).optional(),
      })
      .strict()
      .refine((v) => v.action !== 'reject' || !!v.reason)
      .parse(await req.json());
    const result = await payout(ctx, input.id, input.action, input.reason);
    return ok({ id: result.id, status: result.status });
  });
}
