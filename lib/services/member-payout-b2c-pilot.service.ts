import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { logger } from '@/lib/logger';
import { NotFoundError, ValidationError } from '@/lib/utils/errors';
import { normalizePhone, safeNormalizePhone } from '@/lib/utils/phone';
import { initiateB2C, queryAccountBalance, queryTransactionStatus } from './daraja.service';
import { idField, readFloat, readPayment, readStatus, resultSchema } from './member-payout-daraja-results';
import type { DisbursementRow } from './disbursements.service';
import { computeB2CCharge } from './mpesa-charges.service';
import { buildTemplateLines, resolvePostingTemplate } from './posting-templates.service';

import { MIN_MEMBER_PAYOUT } from '@/lib/validators/mpesa.schema';

type DarajaEnvironment = 'sandbox' | 'production';
type PilotConfig = {
  environment: DarajaEnvironment;
  shortcode: string;
  base: string;
  groups: string[];
  recipient: string | null;
};

function pilotConfig(): PilotConfig | null {
  const environment = process.env.MPESA_ENV;
  if (environment !== 'sandbox' && environment !== 'production') return null;
  const live = environment === 'production';
  if (live !== (process.env.VERCEL_ENV === 'production')) return null;
  const groupList = live
    ? process.env.MPESA_MEMBER_PAYOUT_LIVE_GROUP_IDS
    : process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS;
  const groups = (groupList ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const shortcode = process.env.MPESA_B2C_SHORTCODE?.trim();
  const base = process.env.MPESA_CALLBACK_BASE_URL?.replace(/\/$/, '');
  if (
    !groups.length ||
    !shortcode ||
    !/^\d{5,10}$/.test(shortcode) ||
    !base ||
    !URL.canParse(base) ||
    new URL(base).protocol !== 'https:' ||
    new URL(base).origin !== base ||
    !process.env.MPESA_CONSUMER_KEY?.trim() ||
    !process.env.MPESA_CONSUMER_SECRET?.trim() ||
    !process.env.MPESA_CALLBACK_TOKEN
  )
    return null;
  if (!live) return { environment, shortcode, base, groups, recipient: null };
  const recipient = process.env.MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT?.trim();
  if (groups.length !== 1 || !recipient || !/^254[71]\d{8}$/.test(recipient)) return null;

  if (
    process.env.MPESA_MEMBER_PAYOUT_LIVE_ENABLED !== 'true' ||
    !process.env.MPESA_B2C_INITIATOR_NAME?.trim() ||
    !(process.env.MPESA_B2C_SECURITY_CREDENTIAL?.trim() || process.env.MPESA_B2C_INITIATOR_PASSWORD?.trim())
  )
    return null;
  return { environment, shortcode, base, groups, recipient };
}

type QueryKind = 'balance' | 'status';
type CallbackKind = 'result' | 'timeout' | QueryKind | 'balance_timeout' | 'status_timeout';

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

export function memberPayoutAvailability(groupId: string) {
  const config = pilotConfig();
  return {
    enabled: config?.groups.includes(groupId) ?? false,
    minAmount: MIN_MEMBER_PAYOUT,
  };
}

export function assertMemberPayoutAvailable(groupId: string, amount: number, phone: string | null) {
  const config = pilotConfig();
  if (!config?.groups.includes(groupId))
    throw new ValidationError('The Daraja payout pilot is unavailable for this group');
  if (!Number.isSafeInteger(amount) || amount < MIN_MEMBER_PAYOUT)
    throw new ValidationError(`Member payouts require whole shillings of at least KES ${MIN_MEMBER_PAYOUT}`);
  if (config.environment === 'production' && safeNormalizePhone(phone) !== config.recipient)
    throw new ValidationError('Live pilot requires the designated member number');
  return config;
}

export async function queueMemberPayoutPilot(db: PoolClient, payout: DisbursementRow, phone: string | null) {
  const amount = Number(payout.amount);
  const config = assertMemberPayoutAvailable(payout.group_id, amount, phone);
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
    `INSERT INTO member_payout_b2c_attempts (payout_id, request_id, shortcode, fee, environment) VALUES ($1,$2,$3,$4,$5)`,
    [payout.id, `KY-${randomUUID()}`, config.shortcode, fee, config.environment],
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
  command_id: 'BusinessPayment' | 'BusinessPayToPochi';
  payout_id: string;
  request_id: string;
  environment: DarajaEnvironment;
  shortcode: string;
  fee: string;
  state: 'queued' | 'sending' | 'accepted' | 'unknown' | 'settled' | 'failed';
  candidate_receipt: string | null;
  evidence_conflict: boolean;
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
    `SELECT a.*, d.command_id, d.group_id, d.member_id, d.cash_account_id, d.amount, d.phone,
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

function callbackUrl(base: string, id: string, kind: CallbackKind) {
  return `${base}/api/v1/mpesa/b2c?type=pilot_${kind}&attempt=${id}&token=${callbackToken(id, kind)}`;
}

type Query = {
  id: string;
  payout_id: string;
  kind: QueryKind;
  receipt: string | null;
  conversation_id: string | null;
  originator_id: string | null;
  resolved_at: Date | null;
};

async function prepareQuery(db: PoolClient, row: Attempt, kind: QueryKind, actor?: string) {
  const {
    rows: [query],
  } = await db.query<Query>(
    `INSERT INTO member_payout_b2c_queries (payout_id, kind, receipt, requested_by)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [row.payout_id, kind, kind === 'status' ? row.candidate_receipt : null, actor ?? null],
  );
  return { query, row };
}

async function submitQuery({ query, row }: { query: Query; row: Attempt }, base: string) {
  const urls = {
    environment: row.environment,
    resultUrl: callbackUrl(base, query.id, query.kind),
    timeoutUrl: callbackUrl(base, query.id, `${query.kind}_timeout`),
  };
  try {
    const response = query.receipt
      ? await queryTransactionStatus(
          {
            transactionId: query.receipt,
            partyA: row.shortcode,
            identifierType: '4',
            remarks: row.reference,
          },
          urls,
        )
      : await queryAccountBalance(row.shortcode, urls);
    if (
      String(response.responseCode) !== '0' ||
      !idField.safeParse(response.conversationId).success ||
      !idField.safeParse(response.originatorConversationId).success
    )
      throw new Error('Unconfirmed query');
    await withAdminDb((db) =>
      db.query(`UPDATE member_payout_b2c_queries SET conversation_id = $2, originator_id = $3 WHERE id = $1`, [
        query.id,
        response.conversationId,
        response.originatorConversationId,
      ]),
    );
  } catch {
    logger.warn('[member-payout-b2c] Daraja query unconfirmed', { queryId: query.id });
    return false;
  }
  await replayEarlyEvidence(row.payout_id, query.id);
  return true;
}

// A callback may precede the HTTP acknowledgement. Replay it after storing the provider IDs.
async function replayEarlyEvidence(id: string, queryId: string | null) {
  const { rows } = await withAdminDb((db) =>
    db.query<{ id: string }>(
      `SELECT id FROM member_payout_b2c_evidence WHERE payout_id = $1
       AND query_id IS NOT DISTINCT FROM $2::uuid AND processed_at IS NULL ORDER BY id`,
      [id, queryId],
    ),
  );
  for (const entry of rows) await processPilotEvidence(entry.id);
}

async function checkFloat(db: PoolClient, row: Attempt) {
  // Serialize the claim across groups using this sender. Subtract unsettled
  // debits and debits settled since the balance was requested.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
    `member-payout-b2c-${row.environment}`,
    row.shortcode,
  ]);
  const {
    rows: [snapshot],
  } = await db.query<{ enough: boolean | null }>(
    `WITH latest AS (
       SELECT requested_at, utility_kes, charges_kes FROM member_payout_b2c_queries
       WHERE payout_id = $1 AND kind = 'balance' AND requested_at > clock_timestamp() - interval '2 minutes'
       ORDER BY requested_at DESC LIMIT 1
     )
     SELECT CASE WHEN q.charges_kes IS NULL THEN
         q.utility_kes >= d.principal + d.fees
       ELSE q.utility_kes >= d.principal AND q.charges_kes >= d.fees END AS enough
       FROM latest q CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(r.amount), 0) + $4::numeric AS principal, COALESCE(SUM(a.fee), 0) + $5::numeric AS fees
           FROM member_payout_b2c_attempts a JOIN disbursement_requests r ON r.id = a.payout_id
          WHERE a.environment = $2 AND a.shortcode = $3
            AND (a.state IN ('sending','accepted','unknown') OR r.completed_at >= q.requested_at)
       ) d`,
    [row.payout_id, row.environment, row.shortcode, row.amount, row.fee],
  );
  if (snapshot?.enough === true) return 'ready';
  await db.query('UPDATE disbursement_requests SET failure_reason = $2 WHERE id = $1', [
    row.payout_id,
    snapshot?.enough === false
      ? 'Insufficient verified B2C funds for principal and fees'
      : 'Waiting for a verified Daraja Account Balance result',
  ]);
  return snapshot ? 'wait' : 'query';
}

export async function dispatchMemberPayoutPilot(id: string) {
  const send = await withAdminDb(async (db) => {
    const row = await lockAttempt(db, id);
    if (!row || row.state !== 'queued' || row.payout_status !== 'approved') return null;
    const config = pilotConfig();
    if (
      !config?.groups.includes(row.group_id) ||
      config.shortcode !== row.shortcode ||
      config.environment !== row.environment
    )
      return null;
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
    assertMemberPayoutAvailable(row.group_id, Number(row.amount), row.phone);
    const { assertWhatsAppRelease } = await import('./whatsapp-payment-approvals.service');
    await assertWhatsAppRelease(db, 'disbursement_requests', id);
    const funds = await checkFloat(db, row);
    if (funds === 'wait') return null;
    if (funds === 'query') return { ...(await prepareQuery(db, row, 'balance')), base: config.base };
    const callback = (kind: CallbackKind) => callbackUrl(config.base, id, kind);
    await db.query("UPDATE member_payout_b2c_attempts SET state = 'sending' WHERE payout_id = $1", [id]);
    await db.query(
      "UPDATE disbursement_requests SET status = 'dispatched', dispatched_at = clock_timestamp(), failure_reason = NULL WHERE id = $1",
      [id],
    );
    return { row, resultUrl: callback('result'), timeoutUrl: callback('timeout') };
  });
  if (!send) return;
  if ('query' in send) {
    await submitQuery(send, send.base);
    return;
  }

  try {
    const response = await initiateB2C(
      {
        phone: send.row.phone,
        amount: Number(send.row.amount),
        commandId: send.row.command_id,
        remarks: send.row.reference,
      },
      {
        requestId: send.row.request_id,
        environment: send.row.environment,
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
  await replayEarlyEvidence(id, null);
}

async function insertEvidence(db: PoolClient, id: string, kind: CallbackKind, body: unknown, queryId?: string) {
  const payload = JSON.stringify(body);
  const fingerprint = createHash('sha256')
    .update(queryId ?? '')
    .update(payload)
    .digest('hex');
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO member_payout_b2c_evidence (payout_id, kind, fingerprint, body, query_id)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (payout_id, kind, fingerprint) DO UPDATE SET fingerprint = EXCLUDED.fingerprint
     RETURNING id`,
    [id, kind, fingerprint, payload, queryId ?? null],
  );
  return rows[0].id;
}

export async function recordPilotCallback(id: string, kind: CallbackKind, body: unknown) {
  return withAdminDb(async (db) => {
    if (kind !== 'result' && kind !== 'timeout') {
      const {
        rows: [query],
      } = await db.query<Query>('SELECT * FROM member_payout_b2c_queries WHERE id = $1 AND kind = $2', [
        id,
        kind.split('_')[0],
      ]);
      if (!query) return null;
      await lockAttempt(db, query.payout_id);
      return insertEvidence(db, query.payout_id, kind, body, id);
    }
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
     VALUES ($1,'b2c','outbound',$2,$3,'completed',$4,$5,$6,$7,$8,$9,now()) RETURNING id`,
    [
      row.group_id,
      row.phone,
      row.amount,
      row.reference,
      row.environment === 'sandbox',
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
     VALUES ($1,$2,$3,$4,$5,$6,$7,'completed',$8,$9,$10,$11,$12,now()) RETURNING id`,
    [
      row.group_id,
      tx.id,
      row.provider_originator_id ?? row.request_id,
      row.provider_conversation_id,
      row.phone,
      row.amount,
      row.command_id,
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
    isTest: row.environment === 'sandbox',
  });
  if (posted !== 'posted') throw new Error('The pilot payout journal could not be posted');
  await releaseHold(db, row);
  await db.query(
    `UPDATE disbursement_requests SET status = 'completed', completed_at = clock_timestamp(), failure_reason = NULL,
       mpesa_receipt_number = $2, b2c_transaction_id = $3 WHERE id = $1`,
    [row.payout_id, receipt, b2c.id],
  );
  await db.query("UPDATE member_payout_b2c_attempts SET state = 'settled' WHERE payout_id = $1", [row.payout_id]);
  return true;
}

type Evidence = { payout_id: string; query_id: string | null; kind: CallbackKind | 'statement'; body: unknown };

async function applyQueryEvidence(db: PoolClient, row: Attempt, entry: Evidence) {
  const {
    rows: [query],
  } = await db.query<Query>(`SELECT * FROM member_payout_b2c_queries WHERE id = $1 AND payout_id = $2 FOR UPDATE`, [
    entry.query_id,
    row.payout_id,
  ]);
  if (!query || query.resolved_at || entry.kind.endsWith('_timeout')) return;
  if (!query.conversation_id || !query.originator_id) {
    const { rowCount } = await db.query(
      "SELECT 1 FROM member_payout_b2c_queries WHERE id = $1 AND requested_at > now() - interval '2 minutes'",
      [query.id],
    );
    if (rowCount) return 'defer';
    return;
  }
  const parsed = resultSchema.safeParse(entry.body);
  if (!parsed.success) return;
  const result = parsed.data.Result;
  if (query.conversation_id !== result.ConversationID || query.originator_id !== result.OriginatorConversationID) {
    logger.warn('[member-payout-b2c] mismatched query result', { queryId: query.id });
    return;
  }
  if (query.kind === 'balance') {
    if (row.state !== 'queued') return;
    const funds = readFloat(result);
    if (!funds) return;
    const { rowCount } = await db.query(
      `UPDATE member_payout_b2c_queries SET utility_kes = $2, charges_kes = $3, resolved_at = now()
       WHERE id = $1 AND requested_at > clock_timestamp() - interval '2 minutes'`,
      [query.id, funds.utility, funds.charges],
    );
    if (rowCount) return 'dispatch';
    return;
  }
  if (!query.receipt || query.receipt !== row.candidate_receipt || row.evidence_conflict) return;
  const outcome = readStatus(result, row, query.receipt);
  if (!outcome) return;
  await db.query('UPDATE member_payout_b2c_queries SET resolved_at = now() WHERE id = $1', [query.id]);
  if (row.state !== 'unknown') {
    if ((outcome === 'failed' && row.state === 'settled') || (outcome === 'paid' && row.state === 'failed'))
      await flagConflict(db, row.payout_id);
    return;
  }
  if (outcome === 'failed') {
    // Never release a reservation while there is a potential success awaiting posting.
    const { rowCount } = await db.query(
      `SELECT 1 FROM member_payout_b2c_evidence WHERE payout_id = $1
        AND ((kind = 'result' AND body->'Result'->>'ResultCode' = '0')
             OR (kind IN ('result', 'status') AND processed_at IS NULL AND query_id IS DISTINCT FROM $2))
        LIMIT 1`,
      [row.payout_id, query.id],
    );
    if (rowCount) {
      await flagConflict(db, row.payout_id);
      return;
    }
    await failPayout(db, row, 'Final failure confirmed by Daraja Transaction Status');
  } else {
    await settlePaid(db, row, query.receipt, entry.body);
  }
  await db.query('UPDATE disbursement_requests SET reconciled_at = now() WHERE id = $1', [row.payout_id]);
  if (outcome === 'paid') return 'completed';
}

async function applyEvidence(db: PoolClient, row: Attempt, entry: Evidence) {
  if (entry.query_id) return applyQueryEvidence(db, row, entry);
  // An operator's statement is never proof of settlement.
  if (entry.kind === 'statement') return;
  if (entry.kind === 'timeout') {
    await markUnknown(db, row, 'Daraja queue timed out. Await a result or a verified status.');
    return;
  }
  if (row.state === 'sending') return 'defer';
  const parsed = resultSchema.safeParse(entry.body);
  if (!parsed.success) {
    await markUnknown(db, row, 'Invalid Daraja result. Verify provider evidence.');
    return;
  }
  const result = parsed.data.Result;
  const payment = readPayment(result, row);
  if (
    (row.provider_conversation_id && row.provider_conversation_id !== result.ConversationID) ||
    (row.provider_originator_id && row.provider_originator_id !== result.OriginatorConversationID) ||
    (row.candidate_receipt && payment && row.candidate_receipt !== payment.receipt)
  ) {
    await flagConflict(db, row.payout_id);
    await markUnknown(db, row, 'Conflicting provider identifiers. Review the payout before reconciliation.');
    return;
  }
  if (row.state === 'settled' || row.state === 'failed') {
    if (
      row.state === 'settled'
        ? result.ResultCode !== 0 || payment?.receipt !== row.mpesa_receipt_number
        : result.ResultCode === 0
    )
      await flagConflict(db, row.payout_id);
    return;
  }
  if (payment) {
    await db.query('UPDATE member_payout_b2c_attempts SET candidate_receipt = $2 WHERE payout_id = $1', [
      row.payout_id,
      payment.receipt,
    ]);
  }
  if (
    result.ResultCode !== 0 ||
    !payment?.matches ||
    !row.provider_conversation_id ||
    !row.provider_originator_id ||
    row.evidence_conflict
  ) {
    await markUnknown(db, row, 'Incomplete or unsuccessful B2C result. Await matching provider confirmation.');
    return;
  }
  if (await settlePaid(db, row, payment.receipt, entry.body)) return 'completed';
}

export async function processPilotEvidence(id: string) {
  try {
    const work = await withAdminDb(async (db) => {
      const {
        rows: [entry],
      } = await db.query<Evidence>(
        'SELECT payout_id, query_id, kind, body FROM member_payout_b2c_evidence WHERE id = $1 AND processed_at IS NULL',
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
      const action = await applyEvidence(db, row, entry);
      if (action === 'defer') {
        await db.query("UPDATE member_payout_b2c_evidence SET retry_at = now() + interval '15 seconds' WHERE id = $1", [
          id,
        ]);
        return;
      }
      await db.query('UPDATE member_payout_b2c_evidence SET processed_at = now() WHERE id = $1', [id]);
      return { action, payoutId: row.payout_id };
    });
    if (work?.action === 'dispatch') await dispatchMemberPayoutPilot(work.payoutId);
    if (work?.action === 'completed') {
      const { notifyMemberPayout } = await import('./member-payouts.service');
      await notifyMemberPayout(work.payoutId, 'completed');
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

export async function reconcilePilotPayout(id: string, actorId: string) {
  // Read-only checks remain available while the new-send switch is off.
  const base = process.env.MPESA_CALLBACK_BASE_URL?.replace(/\/$/, '');
  const request = await withAdminDb(async (db) => {
    const row = await lockAttempt(db, id);
    if (!row) throw new NotFoundError('Member payout B2C attempt', id);
    if (row.state !== 'unknown' || row.evidence_conflict)
      throw new ValidationError('Only unresolved payouts without conflicting identifiers can be queried');
    if (!row.candidate_receipt)
      throw new ValidationError(
        'No provider transaction ID is available. Keep the hold and trace the original request with Safaricom.',
      );
    if (
      row.environment !== process.env.MPESA_ENV ||
      row.shortcode !== process.env.MPESA_B2C_SHORTCODE?.trim() ||
      !base ||
      !URL.canParse(base) ||
      new URL(base).protocol !== 'https:' ||
      new URL(base).origin !== base ||
      !process.env.MPESA_CALLBACK_TOKEN
    )
      throw new ValidationError('The original sender and callback configuration are required');
    const { rowCount } = await db.query(
      `SELECT 1 FROM member_payout_b2c_queries WHERE payout_id = $1 AND kind = 'status'
         AND requested_at > now() - interval '2 minutes' LIMIT 1`,
      [id],
    );
    if (rowCount) return null;
    return { ...(await prepareQuery(db, row, 'status', actorId)), base };
  });
  if (request && !(await submitQuery(request, request.base)))
    throw new ValidationError('Daraja status query was not confirmed. The reservation remains in place.');
  return getPilotPayout(id);
}

export async function listPendingPilotPayouts() {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT d.id, d.reference, d.amount, g.name AS group_name, d.failure_reason,
         a.environment, a.state, a.evidence_conflict,
         a.state = 'unknown' AND a.candidate_receipt IS NOT NULL AND NOT a.evidence_conflict
         AND NOT EXISTS (SELECT 1 FROM member_payout_b2c_queries q
                         WHERE q.payout_id = d.id AND q.kind = 'status'
                           AND q.requested_at > now() - interval '2 minutes') AS can_query
       FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id
       JOIN groups g ON g.id = d.group_id
       WHERE a.state NOT IN ('settled','failed') OR a.evidence_conflict
       ORDER BY a.evidence_conflict DESC, (a.state = 'unknown') DESC, a.created_at ASC`,
    );
    return rows;
  });
}

export async function getPilotPayout(id: string) {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT a.payout_id, a.state, a.environment, a.shortcode, a.request_id, a.provider_originator_id, a.provider_conversation_id,
              a.evidence_conflict, a.candidate_receipt,
              (SELECT max(q.requested_at) FROM member_payout_b2c_queries q WHERE q.payout_id = a.payout_id AND q.kind = 'status') AS last_status_query_at,
              d.status, d.amount, d.phone, d.mpesa_receipt_number, d.failure_reason,
              (SELECT count(*)::int FROM member_payout_b2c_evidence e
                WHERE e.payout_id = a.payout_id AND e.processed_at IS NULL) AS pending_evidence
         FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id WHERE a.payout_id = $1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError('Member payout B2C attempt', id);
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
    const config = pilotConfig();
    const queued = config
      ? (
          await db.query<{ payout_id: string }>(
            `SELECT a.payout_id FROM member_payout_b2c_attempts a JOIN disbursement_requests d ON d.id = a.payout_id
        WHERE a.state = 'queued' AND d.group_id::text = ANY($1::text[]) AND a.shortcode = $2
          AND a.environment = $3
        ORDER BY (SELECT max(q.requested_at) FROM member_payout_b2c_queries q WHERE q.payout_id = a.payout_id) NULLS FIRST, a.created_at LIMIT 1`,
            [config.groups, config.shortcode, config.environment],
          )
        ).rows
      : [];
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
