export const dynamic = 'force-dynamic';
/**
 * POST /api/v1/mpesa/b2b              â€” Initiate B2B transfer (chairperson+)
 * POST /api/v1/mpesa/b2b?type=result  â€” Safaricom result callback
 * POST /api/v1/mpesa/b2b?type=timeout â€” Safaricom timeout callback
 * GET  /api/v1/mpesa/b2b              â€” List B2B transactions for the group
 */
import { DEFAULT_MIN_WITHDRAWAL_KES } from '@/types/enums';
import { NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod/v3';
import { withPermission } from '@/lib/auth/middleware';
import { isValidCallbackToken } from '@/lib/services/daraja.service';
import { handleB2BResult } from '@/lib/services/mpesa.service';
import {
  handleCampaignWithdrawalResult,
  handleSettlementB2BResult,
  handleVendorPaymentResult,
} from '@/lib/services/settlement-callbacks.service';
import { ok, handleError } from '@/lib/utils/response';
import { withDb, type TenantContext } from '@/lib/db';
import { assertAuthFresh } from '@/lib/services/membership-guard';
import { requirePermission } from '@/lib/auth/permissions';
import { ValidationError } from '@/lib/utils/errors';
import { logger } from '@/lib/logger';

const B2BSchema = z.object({
  amount: z
    .number()
    .int()
    .safe()
    .min(DEFAULT_MIN_WITHDRAWAL_KES, `Minimum amount is KES ${DEFAULT_MIN_WITHDRAWAL_KES}`),
  receiverShortcode: z.string().min(3).max(20),
  receiverIdentifier: z.enum(['2', '4']).optional(),
  commandId: z.enum(['BusinessBuyGoods', 'BusinessPayBill', 'B2CAccountTopUp']),
  accountReference: z.string().min(1).max(20),
  remarks: z.string().min(1).max(100),
  requester: z.string().optional(),
});

function callerIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? '0.0.0.0';
}

const ack = () => NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });

export async function POST(req: NextRequest): Promise<Response> {
  const type = req.nextUrl.searchParams.get('type');
  const ip = callerIp(req);

  if (type === 'result' || type === 'timeout') {
    // Bank Accounts / Settlements / Vendor Payments rebuild, Phase 0: B2B
    // callbacks carried no authenticity check at all until now — mirrors the
    // B2C route's identical guard (daraja.service.ts's CALLBACK_TOKEN
    // comment). Acked (not rejected) so a prober learns nothing.
    if (!isValidCallbackToken(req.nextUrl.searchParams.get('token'))) {
      logger.warn('[b2b callback] invalid or missing token — dropped', { type, ip });
      return ack();
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return ack();
    }
    const settlement = req.nextUrl.searchParams.get('safia');
    if (settlement) {
      try {
        const { settlementResult } = await import('@/lib/services/safia-settlements');
        await settlementResult(settlement, 'b2b', type, body);
        return ack();
      } catch {
        return new NextResponse('Try again later', { status: 503 });
      }
    }

    try {
      const { persistGroupPaymentResult } = await import('@/lib/services/group-payment-results.service');
      await persistGroupPaymentResult('b2b', type, body, ip);
    } catch {
      logger.error('[daraja] could not persist group payment callback');
      return new NextResponse('Try again later', { status: 503 });
    }

    // A timeout cannot prove a failure. Keep the reservation for reconciliation.
    if (type === 'timeout') return ack();

    // Four handlers, one callback: Daraja gives us only an
    // OriginatorConversationID, and it may belong to mpesa_b2b_transactions,
    // settlement_requests, vendor_payments, or campaign_withdrawals (a
    // Changi$ha payout to a paybill/till). Each handler is a safe no-op for a
    // row it doesn't own (its own `WHERE originator_conversation_id` matches
    // nothing), so calling all of them is simpler and less brittle than a
    // lookup-then-dispatch — and each is independently try/caught so one
    // failing can't starve the others.
    after(async () => {
      try {
        await handleB2BResult(body, ip);
      } catch (err) {
        logger.error('[b2b result]', err);
      }

      try {
        await handleSettlementB2BResult(body, ip);
      } catch (err) {
        logger.error('[b2b result → settlement]', err);
      }

      try {
        await handleVendorPaymentResult(body, ip, 'b2b');
      } catch (err) {
        logger.error('[b2b result → vendor payment]', err);
      }

      try {
        await handleCampaignWithdrawalResult(body, ip, 'b2b');
      } catch (err) {
        logger.error('[b2b result → campaign withdrawal]', err);
      }
    });
    return ack();
  }

  // Authenticated B2B initiation
  return withPermission(req, 'payments.disburse', async (auth) => {
    try {
      const permissions = await assertAuthFresh(auth);
      requirePermission({ role: auth.role, permissions }, 'payments.disburse');
      requirePermission({ role: auth.role, permissions }, 'treasury.manage');
      const input = B2BSchema.parse(await req.json());
      if (
        input.requester ||
        (input.receiverIdentifier && input.receiverIdentifier !== (input.commandId === 'BusinessBuyGoods' ? '2' : '4'))
      )
        throw new ValidationError('The receiver identifier must match the business payment method');
      const { vendorPaymentsService } = await import('@/lib/services/vendor-payments.service');
      const payment = await vendorPaymentsService.initiate(auth, {
        channel: 'b2b',
        b2bCommand: input.commandId,
        amount: input.amount,
        payeeName: input.remarks,
        payeeShortcode: input.receiverShortcode,
        payeeAccount: input.accountReference,
        idempotencyKey: req.headers.get('idempotency-key') ?? '',
      });
      return ok({ id: payment.id, status: payment.status, message: 'Review this payment in Treasury.' });
    } catch (err) {
      return handleError(err);
    }
  });
}

export async function GET(req: NextRequest): Promise<Response> {
  return withPermission(req, 'mpesa.view', async (auth) => {
    try {
      const ctx: TenantContext = {
        userId: auth.userId,
        groupId: auth.groupId,
        role: auth.role,
        organizationId: auth.organizationId,
      };
      const rows = await withDb(ctx, async (db) => {
        const { rows } = await db.query(
          `SELECT b.*, m.first_name||' '||m.last_name AS initiated_by_name
           FROM mpesa_b2b_transactions b
           LEFT JOIN members m ON m.id=b.initiated_by
           WHERE b.group_id=$1 ORDER BY b.created_at DESC LIMIT 50`,
          [auth.groupId],
        );
        return rows;
      });
      return ok(rows);
    } catch (err) {
      return handleError(err);
    }
  });
}
