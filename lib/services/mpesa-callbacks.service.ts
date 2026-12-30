/**
 * M-Pesa callback audit log, DLQ replay, and the misc async-result callbacks
 * (reversal, balance, transaction status). Split out of mpesa.service.ts
 * (OPTIMIZATION_CLEANUP_AUDIT.md High #9).
 */

import { reverseInvoiceReceipt } from '@/lib/billing/reverse-invoice-receipt';
import { logPaymentEvent } from './mpesa-spine.service';
import { withAdminDb } from '@/lib/db';
import { captureWalletResult } from './wallet-control';
import { assertSafaricomIp } from './daraja.service';
import { handleSTKCallback, runStkPostCommitEffects, type StkCallbackBody } from './mpesa-stk.service';
import { handleC2BConfirmation, type C2BCallbackBody } from './mpesa-c2b.service';

/**
 * Inserts a raw inbound callback into the audit log and returns its id so the
 * route can mark it processed/errored after handling. Callback bodies are the
 * source of truth for the DLQ replay job.
 */
export async function logMpesaCallback(
  callbackType: string,
  callerIp: string,
  rawBody: string,
): Promise<string | null> {
  try {
    return await withAdminDb(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO mpesa_callbacks (callback_type, caller_ip, body)
         VALUES ($1,$2,$3::jsonb)
         RETURNING id`,
        [callbackType, callerIp, rawBody],
      );
      return rows[0]?.id ?? null;
    });
  } catch {
    return null; // audit logging must never block the 200 ACK to Safaricom
  }
}

export async function markCallbackProcessed(id: string): Promise<void> {
  await withAdminDb((db) =>
    db.query(`UPDATE mpesa_callbacks SET processed=true, processing_error=NULL WHERE id=$1`, [id]),
  ).catch(() => {});
}

export async function markCallbackError(id: string, message: string): Promise<void> {
  await withAdminDb((db) =>
    db.query(`UPDATE mpesa_callbacks SET processing_error=$2 WHERE id=$1`, [id, message.slice(0, 2000)]),
  ).catch(() => {});
}

/**
 * Dead-letter replay for inbound money callbacks. Picks unprocessed
 * stk_push / c2b_confirmation rows older than 2 minutes (giving the inline
 * setImmediate handler time to land) and re-runs the idempotent handler.
 * The original validated caller IP is reused, and the IP check is skipped
 * (these bodies were already authenticated when first received).
 */
export async function replayUnprocessedCallbacks(): Promise<{
  examined: number;
  replayed: number;
  failed: number;
}> {
  const rows = await withAdminDb((db) =>
    db
      .query<{ id: string; callback_type: string; caller_ip: string | null; body: unknown }>(
        `SELECT id, callback_type, caller_ip::text AS caller_ip, body
       FROM   mpesa_callbacks
       WHERE  processed = false
         AND  callback_type IN ('stk_push','c2b_confirmation')
         AND  created_at < NOW() - INTERVAL '2 minutes'
       ORDER  BY created_at ASC
       LIMIT  100`,
      )
      .then((r) => r.rows),
  );

  let replayed = 0;
  let failed = 0;
  for (const row of rows) {
    const ip = row.caller_ip ?? '0.0.0.0';
    try {
      if (row.callback_type === 'stk_push') {
        // Same post-commit effects as the live route: without them a replayed
        // callback completed the payment but never credited a top-up or sent
        // the receipt.
        const result = await handleSTKCallback(row.body as StkCallbackBody, ip, { skipIpCheck: true });
        if (result.success && result.paymentId && result.amount) {
          await runStkPostCommitEffects(result.paymentId, result.amount);
        }
      } else {
        await handleC2BConfirmation(row.body as C2BCallbackBody, ip, { skipIpCheck: true });
      }
      await markCallbackProcessed(row.id);
      replayed++;
    } catch (err) {
      await markCallbackError(row.id, String(err));
      failed++;
    }
  }
  return { examined: rows.length, replayed, failed };
}

// ─── Reversal handling ────────────────────────────────────────────────────────

export async function handleReversalResult(body: Record<string, unknown>, callerIp: string): Promise<void> {
  assertSafaricomIp(callerIp);

  type RawResult = {
    Result?: {
      TransactionID?: string;
      ResultCode?: number;
      ResultDesc?: string;
      OriginatorConversationID?: string;
      ConversationID?: string;
      ResultParameters?: { ResultParameter?: { Key: string; Value: unknown }[] };
    };
  };
  const r = (body as RawResult).Result;
  if (!r) return;

  const origId = r.OriginatorConversationID ?? '';
  const success = r.ResultCode === 0;
  const get = (k: string) => r.ResultParameters?.ResultParameter?.find((p) => p.Key === k)?.Value;
  const receipt = get('TransactionReceipt') ?? r.TransactionID;
  if (!origId || typeof r.ResultCode !== 'number' || (success && (typeof receipt !== 'string' || !receipt.trim())))
    return;

  await withAdminDb(async (db) => {
    // TransactionReceipt can identify the reversal itself. Only our matching
    // request identifies the original receipt and group to reverse.
    const {
      rows: [rev],
    } = await db.query<{
      id: string;
      group_id: string;
      original_receipt_number: string;
      amount: string;
      status: string;
    }>(
      `SELECT id,group_id,original_receipt_number,amount,status FROM mpesa_reversals
        WHERE originator_conversation_id=$1 FOR UPDATE`,
      [origId],
    );
    if (!rev || rev.status === 'completed' || rev.status === 'cancelled' || (rev.status === 'failed' && !success))
      return;

    const newStatus = success ? 'completed' : 'failed';
    await db.query(
      `UPDATE mpesa_reversals
       SET status=$1, reversal_receipt=$2, raw_result=$3, result_received_at=NOW()
       WHERE originator_conversation_id=$4`,
      [newStatus, receipt ?? null, JSON.stringify(body), origId],
    );

    // Audit reversal status change
    await db.query(
      `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, NULL, $2, 'mpesa_reversal', $3, $4, $5)`,
      [
        rev.group_id,
        'reversal.result',
        rev.id,
        JSON.stringify({ status: rev.status }),
        JSON.stringify({
          status: newStatus,
          reversal_receipt: receipt ?? null,
        }),
      ],
    );

    if (success && receipt) {
      const {
        rows: [pay],
      } = await db.query<{ id: string; group_id: string; invoice_id: string | null }>(
        // Earlier PayBill callbacks created receipts without linking payments.
        `UPDATE payments p SET status='reversed', allocation_status='reversed',
            invoice_id=COALESCE(p.invoice_id, (
              SELECT r.invoice_id FROM payment_receipts r
              WHERE p.channel='paybill' AND r.group_id=p.group_id AND r.receipt_number=p.mpesa_receipt_number
                AND r.mpesa_receipt=p.mpesa_receipt_number AND r.amount_paid=p.amount
            ))
          WHERE group_id=$1 AND mpesa_receipt_number=$2 AND amount=$3 AND status='completed'
          RETURNING id, group_id, invoice_id`,
        [rev.group_id, rev.original_receipt_number, rev.amount],
      );
      if (!pay) {
        // Partial or unmatched provider results require reconciliation. Never
        // undo the entire payment based on a different amount or group.
        await db.query(`UPDATE mpesa_reversals SET audit_notes=concat_ws(E'\\n',audit_notes,$2::text) WHERE id=$1`, [
          rev.id,
          'Reconciliation required. No completed payment matched the group, original receipt and full amount.',
        ]);
        return;
      }
      if (pay.invoice_id)
        await reverseInvoiceReceipt(db, pay.group_id, pay.invoice_id, rev.original_receipt_number, rev.amount, rev.id);
      await logPaymentEvent(db, pay.id, 'reversed', { reversalId: rev.id, receipt });
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, NULL, $2, 'payment', $3, $4, $5)`,
        [
          pay.group_id,
          'payment.reversed',
          pay.id,
          JSON.stringify({ status: 'completed' }),
          JSON.stringify({ status: 'reversed' }),
        ],
      );
    }

    if (!success) {
      const { rows: logRows } = await db.query<{ id: string }>(
        `INSERT INTO failed_payment_logs
           (group_id, transaction_type, reference_id, failure_reason, failure_code, raw_data)
         VALUES ($1, 'reversal',$2,$3,$4,$5)
         RETURNING id`,
        [rev.group_id, origId, r.ResultDesc ?? '', String(r.ResultCode ?? ''), JSON.stringify(body)],
      );
      if (logRows[0]) {
        await db.query(
          `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, NULL, $2, 'failed_payment_log', $3, NULL, $4)`,
          [
            rev.group_id,
            'reversal.failure_logged',
            logRows[0].id,
            JSON.stringify({
              transaction_type: 'reversal',
              failure_reason: r.ResultDesc,
            }),
          ],
        );
      }
    }
  });
}

// ─── Balance result callback ──────────────────────────────────────────────────

export async function handleBalanceResult(body: Record<string, unknown>, callerIp: string): Promise<void> {
  assertSafaricomIp(callerIp);

  type RawResult = {
    Result?: {
      ResultParameters?: { ResultParameter?: unknown };
      ResultCode?: number;
      ConversationID?: string;
      OriginatorConversationID?: string;
    };
  };
  const r = (body as RawResult).Result;
  if (
    typeof r?.ConversationID !== 'string' ||
    !r.ConversationID.trim() ||
    typeof r.OriginatorConversationID !== 'string' ||
    !r.OriginatorConversationID.trim() ||
    !Number.isInteger(r.ResultCode)
  )
    return;

  await withAdminDb(async (db) => {
    // Both IDs must belong to the same pending balance query. Ignore replays.
    const newStatus = r.ResultCode === 0 ? 'completed' : 'failed';
    const {
      rows: [tx],
    } = await db.query<{ id: string; group_id: string }>(
      `UPDATE mpesa_transactions
       SET status=$1, raw_response=$2, completed_at=NOW()
       WHERE transaction_type='balance_query' AND status='initiated'
         AND originator_conversation_id=$3 AND conversation_id=$4
       RETURNING id, group_id`,
      [newStatus, JSON.stringify(body), r.OriginatorConversationID, r.ConversationID],
    );

    if (!tx && r.ResultCode === 0 && r.ResultParameters) {
      await captureWalletResult(db, r.OriginatorConversationID!, r.ConversationID!, r.ResultParameters.ResultParameter);
    }

    // Audit transaction status change
    if (tx) {
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, NULL, $2, 'mpesa_transaction', $3, $4, $5)`,
        [
          tx.group_id,
          'balance.result',
          tx.id,
          JSON.stringify({ status: 'initiated' }),
          JSON.stringify({ status: newStatus }),
        ],
      );
    }
  });
}

// ─── Transaction Status result ────────────────────────────────────────────────

/**
 * Handles the async Transaction Status query result. Unlike the previous
 * status-only flip, this parses ResultParameters and persists the structured
 * fields Safaricom returns (receipt, amount, party names, reason) so the
 * reconciliation engine can cross-check a queried transaction against our
 * ledger. `skipIpCheck` lets the DLQ replay reuse it.
 */
export async function handleTransactionStatusResult(
  body: Record<string, unknown>,
  callerIp: string,
  opts?: { skipIpCheck?: boolean },
): Promise<void> {
  if (!opts?.skipIpCheck) assertSafaricomIp(callerIp);

  type ResultParam = { Key: string; Value: unknown };
  type RawResult = {
    Result?: {
      ResultCode?: number;
      OriginatorConversationID?: string;
      ConversationID?: string;
      ResultParameters?: { ResultParameter?: ResultParam[] };
    };
  };
  const r = (body as RawResult).Result;
  if (!r) return;

  const params = r.ResultParameters?.ResultParameter ?? [];
  const get = (k: string): string | null => {
    const v = params.find((p) => p.Key === k)?.Value;
    return v == null ? null : String(v);
  };

  const receipt = get('ReceiptNo');
  const amountStr = get('Amount');
  const amount = amountStr != null ? parseFloat(amountStr) : null;

  // Merge a parsed summary alongside the raw body for easy querying later.
  const parsed = {
    receiptNo: receipt,
    transactionStatus: get('TransactionStatus'),
    amount,
    debitPartyName: get('DebitPartyName'),
    creditPartyName: get('CreditPartyName'),
    transactionReason: get('TransactionReason') ?? get('ReasonType'),
    finalisedTime: get('FinalisedTime'),
  };
  const stored = JSON.stringify({ ...body, _parsed: parsed });

  const success = r.ResultCode === 0;

  await withAdminDb(async (db) => {
    // Get transaction for audit
    const { rows: txRows } = await db.query<{ id: string; group_id: string; status: string; amount: string }>(
      `SELECT id, group_id, status, amount FROM mpesa_transactions
       WHERE originator_conversation_id = $1 OR conversation_id = $2
       LIMIT 1`,
      [r.OriginatorConversationID ?? '', r.ConversationID ?? ''],
    );
    const tx = txRows[0];

    const newStatus = success ? 'completed' : 'failed';
    await db.query(
      `UPDATE mpesa_transactions
       SET status               = $1,
           raw_response         = $2::jsonb,
           mpesa_receipt_number = COALESCE(mpesa_receipt_number, $3),
           amount               = CASE WHEN amount = 0 AND $4::numeric IS NOT NULL
                                       THEN $4::numeric ELSE amount END,
           completed_at         = NOW()
       WHERE originator_conversation_id = $5 OR conversation_id = $6`,
      [
        newStatus,
        stored,
        receipt,
        amount != null ? amount.toFixed(2) : null,
        r.OriginatorConversationID ?? '',
        r.ConversationID ?? '',
      ],
    );

    // Audit transaction status change with parsed details
    if (tx) {
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, NULL, $2, 'mpesa_transaction', $3, $4, $5)`,
        [
          tx.group_id,
          'transaction_status.result',
          tx.id,
          JSON.stringify({ status: tx.status, amount: tx.amount }),
          JSON.stringify({
            status: newStatus,
            receipt_number: receipt,
            amount: amount != null ? amount.toFixed(2) : tx.amount,
            debit_party: parsed.debitPartyName,
            credit_party: parsed.creditPartyName,
          }),
        ],
      );
    }
  });
}

// ─── Legacy queryBalance shim (used by existing /mpesa/b2c balance_result) ───

export async function queryBalance(): Promise<{ workingAccount: number; utilityAccount: number }> {
  // Balance is returned asynchronously via /api/v1/mpesa/balance?type=result callback
  // This shim initiates the async request only
  const { queryAccountBalance } = await import('./daraja.service');
  await queryAccountBalance();
  return { workingAccount: 0, utilityAccount: 0 };
}
