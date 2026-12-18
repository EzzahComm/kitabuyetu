import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { logger } from '@/lib/logger';
import { NotFoundError, ValidationError } from '@/lib/utils/errors';
import { normalizePhone, safeNormalizePhone } from '@/lib/utils/phone';
import { initiateB2C } from './daraja.service';
import type { DisbursementRow } from './disbursements.service';
import { computeB2CCharge } from './mpesa-charges.service';
import { buildTemplateLines, resolvePostingTemplate } from './posting-templates.service';

const MAX_PILOT_PAYOUT = 1_000;

function sandboxConfig(groupId: string) {
  const groups = (process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS ?? '').split(',').map((id) => id.trim());
  const shortcode = process.env.MPESA_B2C_SHORTCODE?.trim();
  const base = process.env.MPESA_CALLBACK_BASE_URL?.replace(/\/$/, '');
  if (
    process.env.MPESA_ENV !== 'sandbox' ||
    !groups.includes(groupId) ||
    !shortcode ||
    !/^\d{5,10}$/.test(shortcode) ||
    !base?.startsWith('https://') ||
    !process.env.MPESA_CALLBACK_TOKEN
  )
    return null;
  return { shortcode, base };
}

type CallbackKind = 'result' | 'timeout';

function callbackToken(id: string, kind: CallbackKind) {
  const key = process.env.MPESA_CALLBACK_TOKEN;
  return key ? createHmac('sha256', key).update(`member-payout-b2c:${id}:${kind}`).digest('hex') : null;
}

export function isMemberPayoutCallback(id: string, kind: CallbackKind, token: string | null) {
  const expected = callbackToken(id, kind);
  return (
    !!expected &&
    !!token &&
    /^[a-f0-9]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(token, 'hex'))
  );
}

export async function queueMemberPayoutPilot(db: PoolClient, payout: DisbursementRow, phone: string | null) {
  const config = sandboxConfig(payout.group_id);
  if (!config) throw new ValidationError('The Daraja sandbox pilot is unavailable for this group');
  const amount = Number(payout.amount);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_PILOT_PAYOUT) {
    throw new ValidationError(`The sandbox pilot accepts whole-shilling payouts up to KES ${MAX_PILOT_PAYOUT}`);
  }
  if (!phone || normalizePhone(phone) !== normalizePhone(payout.phone)) {
    throw new ValidationError('The member’s registered number changed. Decline this request and submit it again.');
  }
  const fee = await computeB2CCharge(db, amount);
  const {
    rows: [cash],
  } = await db.query<{ id: string; balance: string; reserved_amount: string }>(
    "SELECT * FROM lock_group_cash_account($1, '1001')",
    [payout.group_id],
  );
  if (cash?.id !== payout.cash_account_id || Number(cash.balance) - Number(cash.reserved_amount) < fee) {
    throw new ValidationError('Insufficient available group cash for the M-Pesa fee');
  }
  await assertCashPosting(db, payout.group_id, amount, fee);
  if (fee > 0) await db.query('SELECT adjust_account_reserved_amount($1, $2)', [cash.id, fee]);
  await db.query(
    `INSERT INTO member_payout_b2c_attempts (payout_id, request_id, shortcode, fee) VALUES ($1,$2,$3,$4)`,
    [payout.id, `KY-${randomUUID()}`, config.shortcode, fee],
  );
}

async function assertCashPosting(db: PoolClient, groupId: string, amount: number, fee: number) {
  const template = await resolvePostingTemplate(db, 'member_payout', { groupId });
  const lines = buildTemplateLines(template, { amount, charge: fee });
  const cashDelta = lines
    .filter((line) => line.accountCode === '1001')
    .reduce((total, line) => total + (line.credit ?? 0) - (line.debit ?? 0), 0);
  if (Math.round(cashDelta * 100) !== Math.round((amount + fee) * 100)) {
    throw new ValidationError('The member payout posting template must charge the reserved Cash/M-Pesa account');
  }
}

type Attempt = {
  payout_id: string;
  request_id: string;
  shortcode: string;
  fee: string;
  state: 'queued' | 'sending' | 'accepted' | 'unknown' | 'settled' | 'failed';
  provider_originator_id: string | null;
  provider_conversation_id: string | null;
  group_id: string;
  member_id: string;
  cash_account_id: string;
  amount: string;
  phone: string;
  reference: string;
  initiated_by: string;
  mpesa_receipt_number: string | null;
  payout_status: string;
};

async function lockAttempt(db: PoolClient, id: string): Promise<Attempt | undefined> {
  const { rows } = await db.query<Attempt>(
    `SELECT a.*, d.group_id, d.member_id, d.cash_account_id, d.amount, d.phone,
            d.reference, d.initiated_by, d.mpesa_receipt_number, d.status AS payout_status
       FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id
      WHERE a.payout_id = $1 FOR UPDATE OF a, d`,
    [id],
  );
  return rows[0];
}

async function releaseHold(db: PoolClient, row: Attempt) {
  await db.query('SELECT adjust_account_reserved_amount($1, $2::numeric - $3::numeric)', [
    row.cash_account_id,
    `-${row.amount}`,
    row.fee,
  ]);
}

async function failPayout(db: PoolClient, row: Attempt, reason: string) {
  await releaseHold(db, row);
  await db.query("UPDATE member_payout_b2c_attempts SET state = 'failed' WHERE payout_id = $1", [row.payout_id]);
  await db.query("UPDATE disbursement_requests SET status = 'failed', failure_reason = $2 WHERE id = $1", [
    row.payout_id,
    reason,
  ]);
}

async function markUnknown(db: PoolClient, row: Attempt, reason: string) {
  if (!['sending', 'accepted', 'unknown'].includes(row.state)) return;
  await db.query("UPDATE member_payout_b2c_attempts SET state = 'unknown' WHERE payout_id = $1", [row.payout_id]);
  await db.query("UPDATE disbursement_requests SET status = 'timed_out', failure_reason = $2 WHERE id = $1", [
    row.payout_id,
    reason,
  ]);
}

export async function dispatchMemberPayoutPilot(id: string) {
  const send = await withAdminDb(async (db) => {
    const row = await lockAttempt(db, id);
    if (!row || row.state !== 'queued' || row.payout_status !== 'approved') return null;
    const config = sandboxConfig(row.group_id);
    if (!config || config.shortcode !== row.shortcode) return null;
    const {
      rows: [member],
    } = await db.query<{ phone: string | null }>(
      `SELECT m.phone FROM group_members gm JOIN members m ON m.id = gm.member_id
        WHERE gm.group_id = $1 AND gm.member_id = $2 AND gm.status = 'active' AND m.is_active`,
      [row.group_id, row.member_id],
    );
    if (safeNormalizePhone(member?.phone) !== normalizePhone(row.phone)) {
      await failPayout(db, row, 'Member was deactivated or their registered number changed before dispatch');
      return null;
    }
    const callback = (kind: CallbackKind) =>
      `${config.base}/api/v1/mpesa/b2c?type=pilot_${kind}&attempt=${id}&token=${callbackToken(id, kind)}`;
    await db.query("UPDATE member_payout_b2c_attempts SET state = 'sending' WHERE payout_id = $1", [id]);
    await db.query("UPDATE disbursement_requests SET status = 'dispatched', dispatched_at = now() WHERE id = $1", [id]);
    return { row, resultUrl: callback('result'), timeoutUrl: callback('timeout') };
  });
  if (!send) return;

  try {
    const response = await initiateB2C(
      {
        phone: send.row.phone,
        amount: Number(send.row.amount),
        commandId: 'BusinessPayment',
        remarks: send.row.reference,
      },
      {
        requestId: send.row.request_id,
        shortcode: send.row.shortcode,
        resultUrl: send.resultUrl,
        timeoutUrl: send.timeoutUrl,
      },
    );
    if (
      String(response.responseCode) !== '0' ||
      !idField.safeParse(response.conversationId).success ||
      !idField.safeParse(response.originatorConversationId).success
    ) {
      throw new Error('Daraja acceptance could not be verified');
    }

    await withAdminDb(async (db) => {
      const current = await lockAttempt(db, id);
      if (!current) throw new Error('Payout attempt is missing');
      if (
        (current.provider_conversation_id && current.provider_conversation_id !== response.conversationId) ||
        (current.provider_originator_id && current.provider_originator_id !== response.originatorConversationId)
      ) {
        await flagConflict(db, id);
        return;
      }
      await db.query(
        `UPDATE member_payout_b2c_attempts
            SET provider_originator_id = $2, provider_conversation_id = $3,
                state = CASE WHEN state = 'sending' THEN 'accepted' ELSE state END
          WHERE payout_id = $1`,
        [id, response.originatorConversationId, response.conversationId],
      );
    });
  } catch {
    logger.warn('[member-payout-b2c] provider acceptance unknown', { payoutId: id });
    await withAdminDb(async (db) => {
      const row = await lockAttempt(db, id);
      if (row) await markUnknown(db, row, 'M-Pesa acceptance is unknown. Verify provider evidence before retrying.');
    });
  }
}

const idField = z.string().trim().min(1).max(100);
const receiptField = z
  .string()
  .trim()
  .min(5)
  .max(50)
  .regex(/^[A-Za-z0-9]+$/)
  .transform((value) => value.toUpperCase());
const resultSchema = z.object({
  Result: z.object({
    ResultCode: z.number().int(),
    OriginatorConversationID: idField,
    ConversationID: idField,
    TransactionID: z.string().optional(),
    ResultParameters: z
      .object({
        ResultParameter: z.array(z.object({ Key: z.string(), Value: z.unknown() })),
      })
      .optional(),
  }),
});

const statementCommon = {
  providerReference: z.string().trim().min(5).max(150),
  shortcode: z.string().regex(/^\d{5,10}$/),
  phone: z
    .string()
    .regex(/^(?:\+?254|0)[17]\d{8}$/)
    .transform(normalizePhone),
  amount: z.number().int().positive(),
};
export const pilotStatementSchema = z.discriminatedUnion('outcome', [
  z.object({ ...statementCommon, outcome: z.literal('paid'), receipt: receiptField }).strict(),
  z.object({ ...statementCommon, outcome: z.literal('failed') }).strict(),
]);

async function insertEvidence(
  db: PoolClient,
  id: string,
  kind: CallbackKind | 'statement',
  body: unknown,
  actor?: string,
) {
  const payload = JSON.stringify(body);
  const fingerprint = createHash('sha256').update(payload).digest('hex');
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO member_payout_b2c_evidence (payout_id, kind, fingerprint, body, recorded_by)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (payout_id, kind, fingerprint) DO UPDATE SET fingerprint = EXCLUDED.fingerprint
     RETURNING id`,
    [id, kind, fingerprint, payload, actor ?? null],
  );
  return rows[0].id;
}

export async function recordPilotCallback(id: string, kind: CallbackKind, body: unknown) {
  return withAdminDb(async (db) => {
    const row = await lockAttempt(db, id);
    if (!row || row.state === 'queued') return null;
    return insertEvidence(db, id, kind, body);
  });
}

async function flagConflict(db: PoolClient, id: string) {
  await db.query('UPDATE member_payout_b2c_attempts SET evidence_conflict = true WHERE payout_id = $1', [id]);
  logger.error('[member-payout-b2c] conflicting provider evidence', { payoutId: id });
}

async function settlePaid(db: PoolClient, row: Attempt, receipt: string, body: unknown) {
  if (row.state === 'settled' && row.mpesa_receipt_number === receipt) return false;
  if (row.state === 'settled' || row.state === 'failed') {
    await flagConflict(db, row.payout_id);
    return false;
  }
  const {
    rows: [tx],
  } = await db.query<{ id: string }>(
    `INSERT INTO mpesa_transactions
       (group_id, transaction_type, direction, phone_number, amount, status, reference, is_test,
        originator_conversation_id, conversation_id, mpesa_receipt_number, raw_response, completed_at)
     VALUES ($1,'b2c','outbound',$2,$3,'completed',$4,true,$5,$6,$7,$8,now()) RETURNING id`,
    [
      row.group_id,
      row.phone,
      row.amount,
      row.reference,
      row.provider_originator_id ?? row.request_id,
      row.provider_conversation_id,
      receipt,
      JSON.stringify(body),
    ],
  );
  const {
    rows: [b2c],
  } = await db.query<{ id: string }>(
    `INSERT INTO mpesa_b2c_transactions
       (group_id, mpesa_transaction_id, originator_conversation_id, conversation_id, phone, amount,
        command_id, status, disbursed_by, source_account, disbursement_request_id,
        mpesa_receipt_number, raw_result, result_received_at)
     VALUES ($1,$2,$3,$4,$5,$6,'BusinessPayment','completed',$7,$8,$9,$10,$11,now()) RETURNING id`,
    [
      row.group_id,
      tx.id,
      row.provider_originator_id ?? row.request_id,
      row.provider_conversation_id,
      row.phone,
      row.amount,
      row.initiated_by,
      row.shortcode,
      row.payout_id,
      receipt,
      JSON.stringify(body),
    ],
  );
  await assertCashPosting(db, row.group_id, Number(row.amount), Number(row.fee));
  const { postMemberPayoutJournal } = await import('./member-payouts.service');
  const posted = await postMemberPayoutJournal(db, {
    disbursementRequestId: row.payout_id,
    charge: Number(row.fee),
    receipt,
    mpesaTransactionId: tx.id,
    strict: true,
    isTest: true,
  });
  if (posted !== 'posted') throw new Error('The pilot payout journal could not be posted');
  await releaseHold(db, row);
  await db.query(
    `UPDATE disbursement_requests SET status = 'completed', completed_at = now(), failure_reason = NULL,
       mpesa_receipt_number = $2, b2c_transaction_id = $3 WHERE id = $1`,
    [row.payout_id, receipt, b2c.id],
  );
  await db.query("UPDATE member_payout_b2c_attempts SET state = 'settled' WHERE payout_id = $1", [row.payout_id]);
  return true;
}

type Evidence = { payout_id: string; kind: CallbackKind | 'statement'; body: unknown };

async function applyEvidence(db: PoolClient, row: Attempt, entry: Evidence) {
  if (entry.kind === 'timeout') {
    await markUnknown(db, row, 'Daraja queue timed out. Await a result or verified statement evidence.');
    return;
  }
  if (entry.kind === 'statement') {
    const evidence = pilotStatementSchema.parse(entry.body);
    if (evidence.outcome === 'paid') {
      const posted = await settlePaid(db, row, evidence.receipt, evidence);
      if (posted || (row.state === 'settled' && row.mpesa_receipt_number === evidence.receipt)) {
        await db.query('UPDATE disbursement_requests SET reconciled_at = now() WHERE id = $1', [row.payout_id]);
      }
      return posted;
    } else if (row.state === 'unknown') {
      const { rowCount } = await db.query(
        "SELECT 1 FROM member_payout_b2c_evidence WHERE payout_id = $1 AND kind = 'result' AND processed_at IS NULL LIMIT 1",
        [row.payout_id],
      );
      if (rowCount) throw new Error('Potentially conflicting provider result awaits processing');
      await failPayout(db, row, 'Safaricom final failure verified during reconciliation');
      await db.query('UPDATE disbursement_requests SET reconciled_at = now() WHERE id = $1', [row.payout_id]);
    } else if (row.state === 'settled') {
      await flagConflict(db, row.payout_id);
    }
    return;
  }

  const parsed = resultSchema.safeParse(entry.body);
  if (!parsed.success) {
    await markUnknown(db, row, 'Invalid Daraja result. Verify provider evidence.');
    return;
  }
  const result = parsed.data.Result;
  if (
    (row.provider_conversation_id && row.provider_conversation_id !== result.ConversationID) ||
    (row.provider_originator_id && row.provider_originator_id !== result.OriginatorConversationID)
  ) {
    await flagConflict(db, row.payout_id);
    return;
  }
  if (result.ResultCode !== 0) {
    await markUnknown(db, row, 'Daraja returned a non-success result. Verify final failure before releasing funds.');
    return;
  }
  const param = (key: string) => result.ResultParameters?.ResultParameter.find((value) => value.Key === key)?.Value;
  const receipt = receiptField.safeParse(param('TransactionReceipt') ?? result.TransactionID);
  const amount = param('TransactionAmount');
  if (!receipt.success || !['number', 'string'].includes(typeof amount) || Number(amount) !== Number(row.amount)) {
    await markUnknown(db, row, 'Daraja result did not match the expected receipt or amount.');
    return;
  }
  await db.query(
    `UPDATE member_payout_b2c_attempts SET provider_originator_id = $2, provider_conversation_id = $3 WHERE payout_id = $1`,
    [row.payout_id, result.OriginatorConversationID, result.ConversationID],
  );
  return settlePaid(
    db,
    {
      ...row,
      provider_originator_id: result.OriginatorConversationID,
      provider_conversation_id: result.ConversationID,
    },
    receipt.data,
    entry.body,
  );
}

export async function processPilotEvidence(id: string) {
  try {
    const completed = await withAdminDb(async (db) => {
      const {
        rows: [entry],
      } = await db.query<Evidence>(
        'SELECT payout_id, kind, body FROM member_payout_b2c_evidence WHERE id = $1 AND processed_at IS NULL',
        [id],
      );
      if (!entry) return;
      const row = await lockAttempt(db, entry.payout_id);
      if (!row) throw new Error('Payout attempt is missing');
      const pending = await db.query(
        'SELECT 1 FROM member_payout_b2c_evidence WHERE id = $1 AND processed_at IS NULL FOR UPDATE',
        [id],
      );
      if (!pending.rowCount) return;
      const posted = await applyEvidence(db, row, entry);
      await db.query('UPDATE member_payout_b2c_evidence SET processed_at = now() WHERE id = $1', [id]);
      return posted ? row.payout_id : null;
    });
    if (completed && process.env.MPESA_ENV === 'sandbox') {
      const { notifyMemberPayout } = await import('./member-payouts.service');
      await notifyMemberPayout(completed, 'completed');
    }
  } catch {
    await withAdminDb((db) =>
      db.query(
        "UPDATE member_payout_b2c_evidence SET retry_at = now() + interval '5 minutes' WHERE id = $1 AND processed_at IS NULL",
        [id],
      ),
    );
    logger.error('[member-payout-b2c] evidence processing must be retried', { evidenceId: id });
  }
}

export async function reconcilePilotPayout(id: string, actorId: string, input: z.infer<typeof pilotStatementSchema>) {
  const evidenceId = await withAdminDb(async (db) => {
    const row = await lockAttempt(db, id);
    if (!row) throw new NotFoundError('Sandbox B2C attempt', id);
    if (row.state !== 'unknown') throw new ValidationError('Only payouts with an unknown outcome can be reconciled');
    if (
      row.shortcode !== input.shortcode ||
      normalizePhone(row.phone) !== input.phone ||
      Number(row.amount) !== input.amount
    ) {
      throw new ValidationError('Provider evidence does not match the payout shortcode, phone and amount');
    }
    return insertEvidence(db, id, 'statement', input, actorId);
  });
  await processPilotEvidence(evidenceId);
  return getPilotPayout(id);
}

export async function getPilotPayout(id: string) {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT a.payout_id, a.state, a.shortcode, a.request_id, a.provider_originator_id, a.provider_conversation_id,
              a.evidence_conflict, d.status, d.amount, d.phone, d.mpesa_receipt_number, d.failure_reason,
              (SELECT count(*)::int FROM member_payout_b2c_evidence e
                WHERE e.payout_id = a.payout_id AND e.processed_at IS NULL) AS pending_evidence
         FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id WHERE a.payout_id = $1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError('Sandbox B2C attempt', id);
    return rows[0];
  });
}

export async function sweepMemberPayoutPilot() {
  const work = await withAdminDb(async (db) => {
    const { rows: evidence } = await db.query<{ id: string }>(
      `SELECT id FROM member_payout_b2c_evidence
        WHERE processed_at IS NULL AND retry_at <= now() ORDER BY retry_at, id LIMIT 10`,
    );
    const { rows: stale } = await db.query<{ payout_id: string }>(
      `SELECT a.payout_id FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id
        WHERE a.state IN ('sending', 'accepted') AND d.dispatched_at < now() - interval '10 minutes'
        ORDER BY d.dispatched_at LIMIT 10`,
    );
    const { rows: queued } = await db.query<{ payout_id: string }>(
      `SELECT a.payout_id FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id
        WHERE a.state = 'queued' AND d.group_id::text = ANY($1::text[]) AND a.shortcode = $2
        ORDER BY a.created_at LIMIT 1`,
      [
        (process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS ?? '').split(',').map((id) => id.trim()),
        process.env.MPESA_B2C_SHORTCODE?.trim() ?? '',
      ],
    );
    return { evidence, stale, queued };
  });
  for (const entry of work.evidence) await processPilotEvidence(entry.id);
  for (const item of work.stale) {
    await withAdminDb(async (db) => {
      const row = await lockAttempt(db, item.payout_id);
      if (row && row.state !== 'unknown')
        await markUnknown(db, row, 'No timely Daraja result. Verify provider evidence.');
    });
  }
  if (work.queued[0]) await dispatchMemberPayoutPilot(work.queued[0].payout_id);
}
