export const dynamic = 'force-dynamic';
import { after, NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { memberPayoutsService } from '@/lib/services/member-payouts.service';
import { logger } from '@/lib/logger';
import { dispatchMemberPayoutPilot } from '@/lib/services/member-payout-b2c-pilot.service';
import { ok } from '@/lib/utils/response';

/** POST — Kitabu Yetu signs off: queues the sandbox M-Pesa payout. Super-admin only. */
export function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return withPlatformRole(req, 'super_admin', async (ctx) => {
    const { id } = await params;
    const payout = await memberPayoutsService.platformApprove(ctx.userId, id);
    after(() =>
      dispatchMemberPayoutPilot(id).catch(() => {
        logger.error('[member-payout-b2c] approval dispatch worker interrupted', { payoutId: id });
      }),
    );
    return ok(payout);
  });
}
