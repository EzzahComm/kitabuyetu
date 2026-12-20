import { isIP } from 'node:net';
import { withAdminDb } from '@/lib/db';
import { logger } from '@/lib/logger';
import type { B2CResultBody } from './mpesa-b2c.service';

type Rail = 'b2c' | 'b2b';

// Called only after the route has authenticated the callback token. Audit the
// timeout, but only final results with both provider IDs qualify for replay.
export async function persistGroupPaymentResult(rail: Rail, type: 'result' | 'timeout', body: unknown, ip: string) {
  const result = (body as Partial<B2CResultBody> | null)?.Result;
  const caller = isIP(ip) ? ip : '0.0.0.0';
  const payload = JSON.stringify(body);
  await withAdminDb(async (db) => {
    await db.query('INSERT INTO mpesa_callbacks(callback_type,caller_ip,body) VALUES ($1,$2,$3)', [
      rail + '_' + type,
      caller,
      payload,
    ]);
    if (
      !process.env.MPESA_CALLBACK_TOKEN ||
      type !== 'result' ||
      !result ||
      !Number.isSafeInteger(result.ResultCode) ||
      result.ResultCode < 0 ||
      typeof result.OriginatorConversationID !== 'string' ||
      !result.OriginatorConversationID.trim() ||
      typeof result.ConversationID !== 'string' ||
      !result.ConversationID.trim()
    )
      return;
    await db.query(
      `INSERT INTO private.group_payment_results(rail,environment,originator,conversation,payload,caller_ip)
      VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        rail,
        process.env.MPESA_ENV ?? 'sandbox',
        result.OriginatorConversationID,
        result.ConversationID,
        payload,
        caller,
      ],
    );
  });
}

// Recover callbacks that beat the acknowledgement, a terminated after()
// task, or a failed posting. Never invoke a payment endpoint on replay.
export async function replayGroupPaymentResults() {
  const { rows } = await withAdminDb((db) =>
    db.query<{ id: string; kind: string; payload: Record<string, unknown>; rail: Rail; caller_ip: string }>(
      `
    WITH pending AS (
      SELECT 'vendor' AS kind, channel AS rail,originator_conversation_id AS orig,daraja_conversation_id AS conv
        FROM vendor_payments WHERE status IN ('processing','timed_out') AND reconciled_at IS NULL
      UNION ALL SELECT 'settlement','b2b',originator_conversation_id,daraja_conversation_id
        FROM settlement_requests WHERE status IN ('processing','timed_out') AND reconciled_at IS NULL
      UNION ALL SELECT 'campaign',CASE WHEN payout_method='phone' THEN 'b2c' ELSE 'b2b' END,originator_conversation_id,daraja_conversation_id
        FROM campaign_withdrawals WHERE status IN ('processing','timed_out') AND reconciled_at IS NULL
      UNION ALL SELECT 'disbursement','b2c',originator_conversation_id,conversation_id
        FROM mpesa_b2c_transactions WHERE status='initiated' AND disbursement_request_id IS NOT NULL
    ), batch AS (
      SELECT r.id,p.kind FROM private.group_payment_results r
      JOIN pending p ON p.orig=r.originator AND p.conv=r.conversation AND p.rail=r.rail
      WHERE r.environment=$1 AND (r.checked_at IS NULL OR r.checked_at<now()-interval '5 minutes')
      ORDER BY r.checked_at NULLS FIRST,r.received_at LIMIT 20 FOR UPDATE OF r SKIP LOCKED
    )
    UPDATE private.group_payment_results r SET checked_at=now() FROM batch
    WHERE r.id=batch.id RETURNING r.id,r.rail,r.payload,r.caller_ip,batch.kind`,
      [process.env.MPESA_ENV ?? 'sandbox'],
    ),
  );
  if (!rows.length) return;
  const { handleSettlementB2BResult, handleCampaignWithdrawalResult, handleVendorPaymentResult } =
    await import('./settlement-callbacks.service');
  for (const row of rows) {
    try {
      if (row.kind === 'settlement') await handleSettlementB2BResult(row.payload, row.caller_ip);
      else if (row.kind === 'vendor') await handleVendorPaymentResult(row.payload, row.caller_ip, row.rail);
      else if (row.kind === 'campaign') await handleCampaignWithdrawalResult(row.payload, row.caller_ip, row.rail);
      else {
        const { handleB2CResult } = await import('./mpesa-b2c.service');
        await handleB2CResult(row.payload as unknown as B2CResultBody, row.caller_ip);
      }
    } catch {
      logger.error('[group-payments] review unresolved provider result', { eventId: row.id });
    }
  }
}
