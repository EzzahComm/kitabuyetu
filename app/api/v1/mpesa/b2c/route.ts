export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse, after } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { handleB2CResult, handleBalanceResult, type B2CResultBody } from '@/lib/services/mpesa.service';
import { disbursementsService } from '@/lib/services/disbursements.service';
import { handleVendorPaymentResult, handleCampaignWithdrawalResult } from '@/lib/services/settlement-callbacks.service';
import { isValidCallbackToken } from '@/lib/services/daraja.service';
import { assertAuthFresh } from '@/lib/services/membership-guard';
import { requirePermission } from '@/lib/auth/permissions';
import { ok, handleError, errorResponse } from '@/lib/utils/response';
import { logger } from '@/lib/logger';
import { B2CSchema } from '@/lib/validators/mpesa.schema';

function getCallerIp(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? req.headers.get('x-real-ip') ?? '0.0.0.0';
}

function ack(): NextResponse {
  return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
}

/** Callbacks from Safaricom (no JWT) and disbursement initiation (treasurer+) */
export async function POST(req: NextRequest): Promise<Response> {
  const type = req.nextUrl.searchParams.get('type');
  const callerIp = getCallerIp(req);

  const kind = type?.startsWith('pilot_') ? type.slice(6) : null;
  if (
    kind === 'result' ||
    kind === 'timeout' ||
    kind === 'balance' ||
    kind === 'balance_timeout' ||
    kind === 'status' ||
    kind === 'status_timeout'
  ) {
    const { isMemberPayoutCallback, recordPilotCallback, processPilotEvidence } =
      await import('@/lib/services/member-payout-b2c-pilot.service');
    const id = req.nextUrl.searchParams.get('attempt') ?? '';
    if (
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
      !isMemberPayoutCallback(id, kind, req.nextUrl.searchParams.get('token'))
    ) {
      return ack();
    }
    let body: unknown;
    try {
      const raw = await req.text();
      if (raw.length > 32_768) return new NextResponse(null, { status: 413 });
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid result');
    } catch {
      return new NextResponse(null, { status: 400 });
    }
    let evidenceId: string | null;
    try {
      evidenceId = await recordPilotCallback(id, kind, body);
    } catch {
      logger.error('[member-payout-b2c] could not store callback', { payoutId: id });
      return new NextResponse(null, { status: 503 });
    }
    if (evidenceId) after(() => processPilotEvidence(evidenceId));
    return ack();
  }

  if (type === 'result' || type === 'timeout') {
    // Callback authenticity (B2C audit H1): a forged callback that doesn't
    // carry the shared secret is dropped before it can touch any money
    // state. Acked (not rejected) so a prober learns nothing from the
    // response, and logged so a real misconfiguration is visible.
    if (!isValidCallbackToken(req.nextUrl.searchParams.get('token'))) {
      logger.warn('[b2c callback] invalid or missing token — dropped', { type, callerIp });
      return ack();
    }

    let body: B2CResultBody;
    try {
      body = await req.json();
    } catch {
      return ack();
    }
    const settlement = req.nextUrl.searchParams.get('safia');
    if (settlement) {
      try {
        const { settlementResult } = await import('@/lib/services/safia-settlements');
        await settlementResult(settlement, 'b2c', type, body);
        return ack();
      } catch {
        return new NextResponse('Try again later', { status: 503 });
      }
    }
    // Log callback
    try {
      const { persistGroupPaymentResult } = await import('@/lib/services/group-payment-results.service');
      await persistGroupPaymentResult('b2c', type, body, callerIp);
    } catch {
      logger.error('[daraja] could not persist group payment callback');
      return new NextResponse('Try again later', { status: 503 });
    }

    // A queue timeout reports an unknown outcome. Keep the reservation for
    // a final result or reconciliation.
    if (type === 'timeout') return ack();

    // A vendor payment on the 'b2c' channel lands here rather than on the
    // B2B route — same OriginatorConversationID correlation, different
    // Daraja product. handleVendorPaymentResult is a safe no-op when the id
    // isn't a vendor payment, so it can run unconditionally alongside the
    // disbursement handler.
    after(async () => {
      try {
        await handleB2CResult(body, callerIp);
      } catch (err) {
        logger.error('[b2c result]', err);
      }

      try {
        await handleVendorPaymentResult(body as unknown as Record<string, unknown>, callerIp, 'b2c');
      } catch (err) {
        logger.error('[b2c result → vendor payment]', err);
      }

      try {
        await handleCampaignWithdrawalResult(body as unknown as Record<string, unknown>, callerIp, 'b2c');
      } catch (err) {
        logger.error('[b2c result → campaign withdrawal]', err);
      }
    });
    return ack();
  }

  if (type === 'balance_result' || type === 'balance_timeout') {
    // Same authenticity gate as the result/timeout branch above. Phase 4
    // extended the shared-secret mechanism to Account Balance (see the
    // callback-authenticity note in daraja.service.ts) but this branch never
    // got the check, so an anonymous POST here reached handleBalanceResult's
    // UPDATE on mpesa_transactions — which matches on conversation id alone,
    // with no transaction_type restriction, and flips status to 'completed'.
    // assertSafaricomIp downstream is advisory-only by design and logs rather
    // than throws, so it was not a boundary.
    //
    // Live balance queries have pointed at /api/v1/mpesa/balance (which does
    // validate the token) since Phase 4 — queryAccountBalance builds both its
    // ResultURL and QueueTimeOutURL there via withCallbackToken — so this
    // branch is the superseded path and nothing legitimate reaches it
    // untokenised.
    if (!isValidCallbackToken(req.nextUrl.searchParams.get('token'))) {
      logger.warn('[b2c balance callback] invalid or missing token — dropped', { type, callerIp });
      return ack();
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return ack();
    }
    after(async () => {
      try {
        await handleBalanceResult(body, callerIp);
      } catch (err) {
        logger.error('[balance result]', err);
      }
    });
    return ack();
  }

  // Authenticated: initiate a disbursement (spine: reserve → maker-checker → dispatch)
  return withPermission(req, 'payouts.manage', async (auth) => {
    try {
      // Sensitive op (§2.5): outbound money must not ride a stale token.
      // Re-verify against LIVE roles.permissions, not just the token's claim.
      const freshPermissions = await assertAuthFresh(auth);
      requirePermission({ role: auth.role, permissions: freshPermissions }, 'payouts.manage');

      const idempotencyKey = req.headers.get('idempotency-key');
      if (!idempotencyKey) {
        return errorResponse(
          'An Idempotency-Key header is required to initiate a disbursement',
          'IDEMPOTENCY_KEY_REQUIRED',
          400,
        );
      }

      const input = B2CSchema.parse(await req.json());
      const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
      const result = await disbursementsService.initiateDisbursement(ctx, {
        phone: input.phone,
        amount: input.amount,
        occasion: input.occasion,
        commandId: input.commandId,
        loanId: input.loanId,
        idempotencyKey,
      });

      return ok({
        id: result.id,
        status: result.status,
        needsApproval: result.needsApproval,
        message: result.needsApproval
          ? "Disbursement submitted — awaiting a second officer's approval."
          : 'Disbursement initiated. Monitor the result callback.',
      });
    } catch (err) {
      return handleError(err);
    }
  });
}
