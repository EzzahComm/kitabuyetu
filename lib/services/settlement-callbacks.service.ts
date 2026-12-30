/**
 * Daraja result-callback settlement for the two outbound flows this feature
 * owns: settlement sweeps (B2B) and vendor payments (B2C or B2B).
 *
 * Structurally copies mpesa-b2c.service.ts's handleB2CResult: claim the row
 * `FOR UPDATE` by originator_conversation_id, branch success/failure, release
 * the cash reservation exactly once, post the GL entry on success, and write
 * a failed_payment_logs row on failure.
 *
 * Both handlers are safe no-ops when the OriginatorConversationID doesn't
 * belong to their table — the existing B2B/B2C routes call every handler for
 * each callback rather than dispatching on type, so "not my row" must mean
 * "do nothing", not "error". That's also what makes a replayed callback
 * harmless: the locked pending-state check matches nothing the
 * second time.
 */
import { emitWithdrawalEvent, ActivityEventType } from '@/lib/notifications';
import { withAdminDb } from '@/lib/db';
import type { PoolClient } from 'pg';
import { assertSafaricomIp } from './daraja.service';
import { computeB2BCharge, computeB2CCharge } from './mpesa-charges.service';
import {
  postSettlementSweepJournal,
  postVendorPaymentJournal,
  postCampaignWithdrawalJournal,
} from './posting-templates.service';
import { notifyDisbursementCallback } from '@/lib/queue/qstash';
import { notifyWithdrawalOfficers } from './campaign-officer-notices.service';
import { payoutChannel, type PayoutMethod } from '@/lib/campaigns/payout-destination';

// What to tell the disbursement watchdog once a handler's transaction
// commits — fired AFTER withAdminDb resolves, never from inside it. Same
// "don't hold a FOR UPDATE lock open for a network call" reasoning as
// mpesa-b2c.service.ts's handleB2CResult (see its own WatchdogNotifyInfo
// comment for the full rationale).
interface WatchdogNotifyInfo {
  rowId: string;
  eventData: { status: 'failed' | 'completed'; failureReason?: string; receipt?: string | null };
}

type ResultParameter = { Key: string; Value: unknown };

interface DarajaResult {
  Result?: {
    TransactionID?: string;
    ResultCode?: number;
    ResultDesc?: string;
    OriginatorConversationID?: string;
    ConversationID?: string;
    ResultParameters?: { ResultParameter?: ResultParameter | ResultParameter[] };
  };
}

function parseResult(body: Record<string, unknown>) {
  const r = (body as DarajaResult).Result;
  if (
    typeof r?.OriginatorConversationID !== 'string' ||
    !r.OriginatorConversationID.trim() ||
    typeof r.ResultCode !== 'number' ||
    !Number.isSafeInteger(r.ResultCode) ||
    r.ResultCode < 0
  )
    return null;
  // Daraja can serialize a lone parameter as an object on Pochi failures.
  const raw = r.ResultParameters?.ResultParameter ?? [];
  if (
    !Array.isArray(raw) &&
    (r.ResultCode === 0 || typeof raw.Key !== 'string' || !raw.Key.trim() || !('Value' in raw))
  )
    return null;
  const params = Array.isArray(raw) ? raw : [raw];
  const get = (key: string) => params.find((p) => p?.Key === key)?.Value;
  const receipt = get('TransactionReceipt') ?? r.TransactionID;
  const amount = get('TransactionAmount') ?? get('Amount');
  if (
    r.ResultCode === 0 &&
    (typeof receipt !== 'string' ||
      !receipt.trim() ||
      (typeof amount !== 'string' && typeof amount !== 'number') ||
      !Number.isFinite(Number(amount)) ||
      Number(amount) <= 0)
  )
    return null;
  return {
    origId: r.OriginatorConversationID,
    success: r.ResultCode === 0,
    desc: r.ResultDesc ?? '',
    code: r.ResultCode,
    receipt: typeof receipt === 'string' ? receipt.trim() : null,
    amount: Number(amount),
    conversation: typeof r.ConversationID === 'string' ? r.ConversationID : null,
  };
}

/**
 * Releases the cash reservation held against a group's 1001 account.
 * Uses the same SECURITY DEFINER RPCs the disbursement spine does — a plain
 * UPDATE would be blocked by accounts_update's is_system guard.
 */
async function releaseCashReservation(db: PoolClient, groupId: string, amount: string): Promise<void> {
  const { rows } = await db.query<{ id: string }>(`SELECT * FROM lock_group_cash_account($1, '1001')`, [groupId]);
  if (rows[0]) {
    await db.query(`SELECT adjust_account_reserved_amount($1, $2)`, [rows[0].id, `-${amount}`]);
  }
}

/** Settlement sweep (B2B) result callback. */
export async function handleSettlementB2BResult(body: Record<string, unknown>, callerIp: string): Promise<void> {
  assertSafaricomIp(callerIp);
  const parsed = parseResult(body);
  if (!parsed) return;
  const rawBody = JSON.stringify(body);

  const watchdogNotify = await withAdminDb(async (db): Promise<WatchdogNotifyInfo | undefined> => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      amount: string;
    }>(
      `SELECT id, group_id, amount FROM settlement_requests
       WHERE  originator_conversation_id = $1 AND (daraja_conversation_id IS NULL OR daraja_conversation_id=$2)
         AND (status='processing' OR (status='timed_out' AND reconciled_at IS NULL))
       FOR UPDATE`,
      [parsed.origId, parsed.conversation],
    );
    const row = rows[0];
    if (!row || rows.length !== 1) return undefined; // not a settlement, or already settled (replayed callback)

    if (parsed.success) {
      if (parsed.amount !== Number(row.amount)) return undefined;
      await db.query('INSERT INTO private.group_payment_receipts(receipt,subject_id) VALUES ($1,$2)', [
        parsed.receipt,
        row.id,
      ]);
    }
    if (!parsed.success) {
      await db.query(
        `UPDATE settlement_requests
         SET    status = 'failed', failure_reason = $2, completed_at = NOW()
         WHERE  id = $1`,
        [row.id, parsed.desc.slice(0, 500)],
      );

      // Record audit log for settlement failure — system-triggered (Daraja callback)
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          row.group_id,
          null, // system-triggered (Daraja callback)
          'settlement.failed',
          'settlement',
          row.id,
          JSON.stringify({ status: 'processing' }),
          JSON.stringify({ status: 'failed', failure_reason: parsed.desc.slice(0, 500) }),
        ],
      );

      await db.query(
        `INSERT INTO failed_payment_logs
           (group_id, transaction_type, reference_id, failure_reason, failure_code, raw_data)
         VALUES ($1,'b2b',$2,$3,$4,$5)`,
        [row.group_id, parsed.origId, parsed.desc, String(parsed.code), rawBody],
      );
      await releaseCashReservation(db, row.group_id, row.amount);
      return { rowId: row.id, eventData: { status: 'failed', failureReason: parsed.desc } };
    }

    const amount = parseFloat(row.amount);
    const fee = await computeB2BCharge(db, amount);

    const jeId = await postSettlementSweepJournal(db, {
      groupId: row.group_id,
      settlementId: row.id,
      amount,
      fee,
      entryDate: new Date(),
      reference: parsed.receipt ?? parsed.origId,
      createdBy: null,
      isTest: process.env.MPESA_ENV !== 'production',
    });
    // Roll back the receipt claim and keep funds reserved until a journal can be posted.
    if (!jeId) throw new Error('Provider confirmed a payment but its journal was not posted');

    await db.query(
      `UPDATE settlement_requests
       SET    status = 'completed', failure_reason=NULL, completed_at = NOW(), platform_fee = $2
       WHERE  id = $1`,
      [row.id, fee.toFixed(2)],
    );

    // Record audit log for settlement completion — system-triggered (Daraja callback)
    await db.query(
      `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        row.group_id,
        null, // system-triggered (Daraja callback)
        'settlement.completed',
        'settlement',
        row.id,
        JSON.stringify({ status: 'processing' }),
        JSON.stringify({ status: 'completed', platform_fee: fee.toFixed(2), receipt: parsed.receipt }),
      ],
    );

    await releaseCashReservation(db, row.group_id, row.amount);
    return { rowId: row.id, eventData: { status: 'completed', receipt: parsed.receipt } };
  });

  if (watchdogNotify) {
    await notifyDisbursementCallback('settlement', watchdogNotify.rowId, watchdogNotify.eventData);
  }
}

/**
 * Vendor payment result callback — one handler for both channels, called
 * from both the B2B and B2C routes (a given payment's
 * originator_conversation_id only ever matches one of them).
 */
export async function handleVendorPaymentResult(
  body: Record<string, unknown>,
  callerIp: string,
  rail: 'b2c' | 'b2b',
): Promise<void> {
  assertSafaricomIp(callerIp);
  const parsed = parseResult(body);
  if (!parsed) return;
  const rawBody = JSON.stringify(body);

  const watchdogNotify = await withAdminDb(async (db): Promise<WatchdogNotifyInfo | undefined> => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      amount: string;
      channel: 'b2c' | 'b2b';
      expense_account_code: string;
      payee_name: string;
    }>(
      `SELECT id, group_id, amount, channel, expense_account_code, payee_name
       FROM   vendor_payments
       WHERE  originator_conversation_id = $1 AND (daraja_conversation_id IS NULL OR daraja_conversation_id=$2)
         AND (status='processing' OR (status='timed_out' AND reconciled_at IS NULL))
       FOR UPDATE`,
      [parsed.origId, parsed.conversation],
    );
    const row = rows[0];
    if (!row || rows.length !== 1 || rail !== row.channel) return undefined; // not a vendor payment, or already settled

    if (parsed.success) {
      if (parsed.amount !== Number(row.amount)) return undefined;
      await db.query('INSERT INTO private.group_payment_receipts(receipt,subject_id) VALUES ($1,$2)', [
        parsed.receipt,
        row.id,
      ]);
    }
    if (!parsed.success) {
      await db.query(
        `UPDATE vendor_payments
         SET    status = 'failed', failure_reason = $2, completed_at = NOW()
         WHERE  id = $1`,
        [row.id, parsed.desc.slice(0, 500)],
      );

      // Record audit log for vendor payment failure — system-triggered (Daraja callback)
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          row.group_id,
          null, // system-triggered (Daraja callback)
          'vendorPayment.failed',
          'vendor_payment',
          row.id,
          JSON.stringify({ status: 'processing' }),
          JSON.stringify({ status: 'failed', failure_reason: parsed.desc.slice(0, 500) }),
        ],
      );

      await db.query(
        `INSERT INTO failed_payment_logs
           (group_id, transaction_type, reference_id, failure_reason, failure_code, raw_data)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [row.group_id, row.channel, parsed.origId, parsed.desc, String(parsed.code), rawBody],
      );
      await releaseCashReservation(db, row.group_id, row.amount);
      return { rowId: row.id, eventData: { status: 'failed', failureReason: parsed.desc } };
    }

    const amount = parseFloat(row.amount);
    const fee = row.channel === 'b2b' ? await computeB2BCharge(db, amount) : await computeB2CCharge(db, amount);

    const jeId = await postVendorPaymentJournal(db, {
      groupId: row.group_id,
      vendorPaymentId: row.id,
      amount,
      fee,
      expenseAccountCode: row.expense_account_code,
      entryDate: new Date(),
      reference: parsed.receipt ?? parsed.origId,
      createdBy: null,
      isTest: process.env.MPESA_ENV !== 'production',
    });
    // Roll back the receipt claim and keep funds reserved until a journal can be posted.
    if (!jeId) throw new Error('Provider confirmed a payment but its journal was not posted');

    await db.query(
      `UPDATE vendor_payments
       SET    status = 'completed', failure_reason=NULL, completed_at = NOW(), platform_fee = $2
       WHERE  id = $1`,
      [row.id, fee.toFixed(2)],
    );

    // Record audit log for vendor payment completion — system-triggered (Daraja callback)
    await db.query(
      `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        row.group_id,
        null, // system-triggered (Daraja callback)
        'vendorPayment.completed',
        'vendor_payment',
        row.id,
        JSON.stringify({ status: 'processing' }),
        JSON.stringify({ status: 'completed', platform_fee: fee.toFixed(2), receipt: parsed.receipt }),
      ],
    );

    await releaseCashReservation(db, row.group_id, row.amount);
    return { rowId: row.id, eventData: { status: 'completed', receipt: parsed.receipt } };
  });

  if (watchdogNotify) {
    await notifyDisbursementCallback('vendor_payment', watchdogNotify.rowId, watchdogNotify.eventData);
  }
}

/**
 * Changi$ha withdrawal result callback — for both channels: a phone payout
 * reports on the B2C route, a paybill/till payout (migration 202) on the B2B
 * route, and both routes call this. A given withdrawal's
 * originator_conversation_id only ever matches one of them.
 *
 * Unlike handleVendorPaymentResult, the M-Pesa charge is NOT recomputed
 * here: it was already computed and locked in at request time
 * (campaign-withdrawals.service.ts), because net_amount — the figure
 * actually sent to Daraja — depended on knowing it in advance. Recomputing
 * it now (a live balance could theoretically differ from the tier-table
 * lookup at request time) would let this journal's numbers drift from what
 * the beneficiary was actually promised on the request screen.
 */
export async function handleCampaignWithdrawalResult(
  body: Record<string, unknown>,
  callerIp: string,
  rail: 'b2c' | 'b2b',
): Promise<void> {
  assertSafaricomIp(callerIp);
  const parsed = parseResult(body);
  if (!parsed) return;
  const rawBody = JSON.stringify(body);

  const watchdogNotify = await withAdminDb(async (db): Promise<WatchdogNotifyInfo | undefined> => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      campaign_id: string;
      payout_method: PayoutMethod;
      gross_amount: string;
      platform_fee_amount: string;
      mpesa_charge_amount: string;
      net_amount: string;
    }>(
      `SELECT id, group_id, campaign_id, payout_method, gross_amount, platform_fee_amount,
              mpesa_charge_amount, net_amount
       FROM   campaign_withdrawals
       WHERE  originator_conversation_id = $1 AND (daraja_conversation_id IS NULL OR daraja_conversation_id=$2)
         AND (status='processing' OR (status='timed_out' AND reconciled_at IS NULL))
       FOR UPDATE`,
      [parsed.origId, parsed.conversation],
    );
    const row = rows[0];
    if (!row || rows.length !== 1 || rail !== payoutChannel(row.payout_method)) return undefined; // not a campaign withdrawal, or already settled

    if (parsed.success) {
      if (parsed.amount !== Number(row.net_amount)) return undefined;
      await db.query('INSERT INTO private.group_payment_receipts(receipt,subject_id) VALUES ($1,$2)', [
        parsed.receipt,
        row.id,
      ]);
    }
    if (!parsed.success) {
      await db.query(
        `UPDATE campaign_withdrawals
         SET    status = 'failed', failure_reason = $2, completed_at = NOW()
         WHERE  id = $1`,
        [row.id, parsed.desc.slice(0, 500)],
      );

      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          row.group_id,
          null, // system-triggered (Daraja callback)
          'campaignWithdrawal.failed',
          'campaign_withdrawal',
          row.id,
          JSON.stringify({ status: 'processing' }),
          JSON.stringify({ status: 'failed', failure_reason: parsed.desc.slice(0, 500) }),
        ],
      );

      await db.query(
        `INSERT INTO failed_payment_logs
           (group_id, transaction_type, reference_id, failure_reason, failure_code, raw_data)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [row.group_id, payoutChannel(row.payout_method), parsed.origId, parsed.desc, String(parsed.code), rawBody],
      );
      await releaseCashReservation(db, row.group_id, row.gross_amount);
      return { rowId: row.id, eventData: { status: 'failed', failureReason: parsed.desc } };
    }

    const jeId = await postCampaignWithdrawalJournal(db, {
      groupId: row.group_id,
      campaignWithdrawalId: row.id,
      netAmount: parseFloat(row.net_amount),
      platformFeeAmount: parseFloat(row.platform_fee_amount),
      mpesaChargeAmount: parseFloat(row.mpesa_charge_amount),
      entryDate: new Date(),
      reference: parsed.receipt ?? parsed.origId,
      createdBy: null,
      isTest: process.env.MPESA_ENV !== 'production',
    });
    // Roll back the receipt claim and keep funds reserved until a journal can be posted.
    if (!jeId) throw new Error('Provider confirmed a payment but its journal was not posted');

    await db.query(
      `UPDATE campaign_withdrawals
       SET    status = 'completed', failure_reason=NULL, completed_at = NOW()
       WHERE  id = $1`,
      [row.id],
    );

    // Platform revenue recognized only once the money actually moved —
    // matches migration 125's organization_ledger 'fee' row, written at
    // settlement time, not at request time.
    await db.query(
      `INSERT INTO platform_revenue (group_id, kind, amount, reference_type, reference_id, description)
       VALUES ($1, 'transaction_fee', $2, 'campaign_withdrawal', $3, $4)`,
      [row.group_id, row.platform_fee_amount, row.id, `Changi$ha platform fee — campaign ${row.campaign_id}`],
    );

    await db.query(
      `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        row.group_id,
        null, // system-triggered (Daraja callback)
        'campaignWithdrawal.completed',
        'campaign_withdrawal',
        row.id,
        JSON.stringify({ status: 'processing' }),
        JSON.stringify({ status: 'completed', receipt: parsed.receipt }),
      ],
    );

    await releaseCashReservation(db, row.group_id, row.gross_amount);
    return { rowId: row.id, eventData: { status: 'completed', receipt: parsed.receipt } };
  });

  if (watchdogNotify) {
    await notifyDisbursementCallback('campaign_withdrawal', watchdogNotify.rowId, watchdogNotify.eventData);
    // Validated callback, row already settled in the transaction above.
    const ok = watchdogNotify.eventData.status === 'completed';
    await emitWithdrawalEvent(
      watchdogNotify.rowId,
      ok ? ActivityEventType.WITHDRAWAL_COMPLETED : ActivityEventType.WITHDRAWAL_FAILED,
      {
        receipt: ok ? String(watchdogNotify.eventData.receipt ?? '') : null,
        reason: ok ? undefined : String(watchdogNotify.eventData.failureReason ?? ''),
      },
    );
    await notifyWithdrawalOfficers(
      watchdogNotify.rowId,
      ok
        ? { kind: 'completed', receipt: String(watchdogNotify.eventData.receipt ?? '') || undefined }
        : { kind: 'failed', reason: String(watchdogNotify.eventData.failureReason ?? '') || undefined },
    );
  }
}
