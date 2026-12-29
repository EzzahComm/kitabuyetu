import { dispatchFailure, providerFailure } from './vendor-payout-error';
import { assertPayoutReady } from './payout-readiness';
import { hasCurrentKitabuPlan } from '@/lib/billing/subscription-window';
/**
 * Vendor payments — a group paying an external supplier via Daraja B2C,
 * Pochi la Biashara (phone) or B2B (paybill/till shortcode + account). Same spine as
 * settlements.service.ts / disbursements.service.ts: reserve → dual-approve
 * → dispatch outside the transaction → settle on callback.
 *
 * The one thing this flow has that the others don't: a per-row
 * `expense_account_code`, so a group can book each payment to the right
 * expense account rather than everything landing in 5001. It's validated
 * against the group's own active chart AT CREATION TIME — deliberately not
 * deferred to posting time, because by then the money has already left and a
 * bad code would only surface as a silently-skipped journal entry.
 */
import { DEFAULT_MIN_WITHDRAWAL_KES, VENDOR_B2C_PLATFORM_REVIEW_KES } from '@/types/enums';
import type { B2BCommandId } from './daraja.service';
import { withDb, withTransaction, withAdminDb, type TenantContext } from '@/lib/db';
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import { logger } from '@/lib/logger';
import { recordApproval } from './settlement-approvals.service';
import { triggerDisbursementWatchdog } from '@/lib/queue/qstash';

export interface InitiateVendorPaymentInput {
  channel: 'b2c' | 'b2b';
  payToPochi?: boolean;
  b2bCommand?: B2BCommandId;
  payeeName: string;
  payeePhone?: string;
  payeeShortcode?: string;
  payeeAccount?: string;
  amount: number;
  expenseAccountCode?: string;
  description?: string;
  idempotencyKey: string;
}

export interface VendorPaymentRow {
  id: string;
  group_id: string;
  channel: 'b2c' | 'b2b';
  pay_to_pochi: boolean;
  b2b_command: B2BCommandId | null;
  payee_name: string;
  payee_phone: string | null;
  payee_shortcode: string | null;
  payee_account: string | null;
  amount: string;
  expense_account_code: string;
  description: string | null;
  status: string;
  requested_by: string | null;
  requested_at: Date;
  originator_conversation_id: string | null;
  journal_entry_id: string | null;
  platform_fee: string | null;
  completed_at: Date | null;
  failure_reason: string | null;
  idempotency_key: string | null;
  /** Set once ops resolves a 'timed_out' row's true outcome. Migration 135. */
  reconciled_at: Date | null;
}

function assertPhoneVendorPolicy(ctx: TenantContext, amount: number) {
  if (ctx.role !== 'chairperson') throw new ForbiddenError('Only the group chairperson can make vendor phone payments');
  if (amount >= VENDOR_B2C_PLATFORM_REVIEW_KES)
    throw new ValidationError(
      'Vendor phone payments of KES 10,000 or more require Kitabu Yetu review. Contact support.',
    );
}

const DEFAULT_EXPENSE_CODE = '5001';

export const vendorPaymentsService = {
  async initiate(ctx: TenantContext, input: InitiateVendorPaymentInput): Promise<VendorPaymentRow> {
    if (input.channel === 'b2c') assertPhoneVendorPolicy(ctx, input.amount);
    if (!(input.amount > 0)) throw new ValidationError('Amount must be positive');
    if (!input.idempotencyKey || input.idempotencyKey.length > 128) {
      throw new ValidationError('A valid idempotency key is required');
    }
    // Mirrors the DB's own vendor_payments_dest_chk so a bad combination is
    // a clean 400 rather than a constraint violation.
    if (input.channel === 'b2c' && !input.payeePhone) {
      throw new ValidationError('A payee phone number is required for a B2C vendor payment');
    }
    if (input.payToPochi && input.channel !== 'b2c') {
      throw new ValidationError('Pochi la Biashara payments require a payee phone number');
    }
    if (input.channel === 'b2b' && (!input.payeeShortcode || !input.payeeAccount)) {
      throw new ValidationError('A payee shortcode and account are required for a B2B vendor payment');
    }

    if (
      input.channel === 'b2b' &&
      (!/^\d{3,10}$/.test(input.payeeShortcode!) ||
        input.payeeAccount!.length > 20 ||
        !input.payeeAccount!.trim() ||
        !Number.isSafeInteger(input.amount))
    ) {
      throw new ValidationError(
        'Use whole shillings, a numeric business shortcode and a reference of up to 20 characters',
      );
    }
    const expenseCode = input.expenseAccountCode ?? DEFAULT_EXPENSE_CODE;

    return withTransaction(ctx, async (db) => {
      const { rows: existing } = await db.query<VendorPaymentRow>(
        `SELECT * FROM vendor_payments WHERE group_id = $1 AND idempotency_key = $2`,
        [ctx.groupId, input.idempotencyKey],
      );
      if (existing[0]) return existing[0];
      if (!Number.isSafeInteger(input.amount) || input.amount < DEFAULT_MIN_WITHDRAWAL_KES) {
        throw new ValidationError(`Minimum amount is KES ${DEFAULT_MIN_WITHDRAWAL_KES}`);
      }

      assertPayoutReady(input.payToPochi ? 'pochi' : input.channel);

      // Validate the expense account NOW — see the file header for why this
      // can't wait until the GL posting runs.
      const { rows: acctCheck } = await db.query<{ account_code: string }>(
        `SELECT account_code FROM accounts
         WHERE  group_id = $1 AND account_code = $2 AND is_active = true`,
        [ctx.groupId, expenseCode],
      );
      if (!acctCheck[0]) {
        throw new ValidationError(
          `Expense account ${expenseCode} does not exist in this group's active chart of accounts`,
        );
      }

      const { rows: acctRows } = await db.query<{ id: string; balance: string; reserved_amount: string }>(
        `SELECT * FROM lock_group_cash_account($1, '1001')`,
        [ctx.groupId],
      );
      if (!acctRows[0]) {
        throw new ValidationError('Group has no active Cash/M-Pesa account (1001) to pay from');
      }
      const available = parseFloat(acctRows[0].balance) - parseFloat(acctRows[0].reserved_amount);
      if (input.amount > available) {
        throw new ValidationError(`Insufficient available balance (KES ${available.toFixed(2)} available)`);
      }

      await db.query(`SELECT adjust_account_reserved_amount($1, $2)`, [acctRows[0].id, input.amount.toFixed(2)]);

      const { rows: inserted } = await db.query<VendorPaymentRow>(
        `INSERT INTO vendor_payments
           (group_id, channel, payee_name, payee_phone, payee_shortcode, payee_account,
            amount, expense_account_code, description, status, requested_by, idempotency_key, b2b_command, pay_to_pochi)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending_approval',$10,$11,$12,$13)
         RETURNING *`,
        [
          ctx.groupId,
          input.channel,
          input.payeeName,
          input.payeePhone ?? null,
          input.payeeShortcode ?? null,
          input.payeeAccount ?? null,
          input.amount.toFixed(2),
          expenseCode,
          input.description ?? null,
          ctx.userId,
          input.idempotencyKey,
          input.channel === 'b2b' ? (input.b2bCommand ?? 'BusinessPayBill') : null,
          input.payToPochi ?? false,
        ],
      );

      // Record audit log for vendor payment creation — user-triggered
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'vendorPayment.create',
          'vendor_payment',
          inserted[0].id,
          null,
          JSON.stringify({
            channel: input.channel,
            pay_to_pochi: input.payToPochi ?? false,
            payee_name: input.payeeName,
            amount: input.amount.toFixed(2),
            expense_account_code: expenseCode,
            status: 'pending_approval',
          }),
        ],
      );

      return inserted[0];
    });
  },

  async approve(ctx: TenantContext, id: string): Promise<VendorPaymentRow> {
    const row = await withTransaction(ctx, async (db) => {
      const { rows } = await db.query<VendorPaymentRow>(
        `SELECT * FROM vendor_payments
         WHERE  id = $1 AND group_id = $2 AND status = 'pending_approval'
         FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Pending vendor payment', id);

      const prior = rows[0];
      if (!Number.isSafeInteger(Number(prior.amount)) || Number(prior.amount) < DEFAULT_MIN_WITHDRAWAL_KES)
        throw new ValidationError(
          `Reject and recreate this payment for at least KES ${DEFAULT_MIN_WITHDRAWAL_KES} in whole shillings`,
        );
      assertPayoutReady(prior.pay_to_pochi ? 'pochi' : prior.channel);
      if (prior.channel === 'b2c') {
        assertPhoneVendorPolicy(ctx, Number(prior.amount));
        if (prior.requested_by !== ctx.userId)
          throw new ForbiddenError('Only the chairperson who requested this payout can approve it');
        await db.query(
          `INSERT INTO settlement_approvals(subject_type,subject_id,group_id,approver_id,approver_kind,decision)
           VALUES ('vendor_payment',$1,$2,$3,'officer','approved')`,
          [id, ctx.groupId, ctx.userId],
        );
      } else {
        await recordApproval(db, ctx, {
          subjectType: 'vendor_payment',
          subjectId: id,
          initiatedBy: prior.requested_by ?? '',
          decision: 'approved',
        });
      }

      const { rows: updated } = await db.query<VendorPaymentRow>(
        `UPDATE vendor_payments SET status = 'approved' WHERE id = $1 RETURNING *`,
        [id],
      );

      // Record audit log for vendor payment approval — user-triggered
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'vendorPayment.approve',
          'vendor_payment',
          id,
          JSON.stringify({ status: prior.status }),
          JSON.stringify({ status: 'approved' }),
        ],
      );

      return updated[0];
    });

    await dispatchVendorPayment(row.id);
    return this.getById(ctx, row.id);
  },

  async reject(ctx: TenantContext, id: string, reason: string): Promise<VendorPaymentRow> {
    return withTransaction(ctx, async (db) => {
      const { rows } = await db.query<VendorPaymentRow>(
        `SELECT * FROM vendor_payments
         WHERE  id = $1 AND group_id = $2 AND status = 'pending_approval'
         FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Pending vendor payment', id);

      const prior = rows[0];
      await recordApproval(db, ctx, {
        subjectType: 'vendor_payment',
        subjectId: id,
        initiatedBy: prior.requested_by ?? '',
        decision: 'rejected',
        reason,
      });

      const { rows: acctRows } = await db.query<{ id: string }>(`SELECT * FROM lock_group_cash_account($1, '1001')`, [
        ctx.groupId,
      ]);
      if (acctRows[0]) {
        await db.query(`SELECT adjust_account_reserved_amount($1, $2)`, [acctRows[0].id, `-${prior.amount}`]);
      }

      const { rows: updated } = await db.query<VendorPaymentRow>(
        `UPDATE vendor_payments
         SET    status = 'rejected', failure_reason = $2
         WHERE  id = $1 RETURNING *`,
        [id, reason],
      );

      // Record audit log for vendor payment rejection — user-triggered
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'vendorPayment.reject',
          'vendor_payment',
          id,
          JSON.stringify({ status: prior.status }),
          JSON.stringify({ status: 'rejected', failure_reason: reason }),
        ],
      );

      return updated[0];
    });
  },

  async getById(ctx: TenantContext, id: string): Promise<VendorPaymentRow> {
    return withDb(ctx, async (db) => {
      const { rows } = await db.query<VendorPaymentRow>(
        `SELECT * FROM vendor_payments WHERE id = $1 AND group_id = $2`,
        [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Vendor payment', id);
      return rows[0];
    });
  },

  async list(ctx: TenantContext): Promise<VendorPaymentRow[]> {
    return withDb(ctx, async (db) => {
      const { rows } = await db.query<VendorPaymentRow>(
        `SELECT * FROM vendor_payments WHERE group_id = $1 ORDER BY requested_at DESC LIMIT 100`,
        [ctx.groupId],
      );
      return rows;
    });
  },
};

/**
 * Same shape as findStuckDisbursements / findStuckSettlements, including the
 * same requirement to also surface unreconciled 'timed_out' rows — see
 * findStuckDisbursements' own comment for why this isn't optional once the
 * watchdog can write that status.
 */
export async function findStuckVendorPayments(): Promise<{
  count: number;
  samples: { id: string; groupId: string; amount: string; ageMinutes: number }[];
}> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string; group_id: string; amount: string; age_minutes: number }>(
      `SELECT id, group_id, amount,
              EXTRACT(EPOCH FROM (NOW() - requested_at)) / 60 AS age_minutes
       FROM   vendor_payments
       WHERE  (status = 'processing'
                AND requested_at BETWEEN NOW() - INTERVAL '7 days' AND NOW() - INTERVAL '10 minutes')
          OR  (status = 'timed_out' AND reconciled_at IS NULL)
       ORDER  BY requested_at ASC
       LIMIT  20`,
    );
    const samples = rows.map((r) => ({
      id: r.id,
      groupId: r.group_id,
      amount: r.amount,
      ageMinutes: Math.round(Number(r.age_minutes)),
    }));
    if (samples.length > 0) {
      logger.error('[vendor-payments] stuck payouts — no result callback received', {
        count: samples.length,
        samples: samples.slice(0, 5),
      });
    }
    return { count: samples.length, samples };
  });
}

/**
 * Fires the Daraja call for an 'approved' row and flips it to 'processing'.
 * Channel decides which Daraja product: B2C for a phone payee, B2B for a
 * paybill/till. Same single-attempt dispatch shape as
 * every other outbound money path in this codebase.
 */
export async function dispatchVendorPayment(id: string): Promise<void> {
  const claimed = await withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      amount: string;
      channel: 'b2c' | 'b2b';
      pay_to_pochi: boolean;
      b2b_command: B2BCommandId | null;
      payee_name: string;
      payee_phone: string | null;
      payee_shortcode: string | null;
      payee_account: string | null;
    }>(
      `UPDATE vendor_payments
       SET    status = 'processing'
       WHERE  id = $1 AND status = 'approved' AND amount >= $2 AND amount = trunc(amount) AND (channel <> 'b2c' OR amount < $3) AND ${hasCurrentKitabuPlan('vendor_payments.group_id')}
       RETURNING id, group_id, amount, channel, payee_name, payee_phone,
                 payee_shortcode, payee_account, b2b_command, pay_to_pochi`,
      [id, DEFAULT_MIN_WITHDRAWAL_KES, VENDOR_B2C_PLATFORM_REVIEW_KES],
    );

    // Record audit log for vendor payment dispatch — system-triggered
    if (rows[0]) {
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          rows[0].group_id,
          null, // system-triggered (background job)
          'vendorPayment.dispatch',
          'vendor_payment',
          id,
          JSON.stringify({ status: 'approved' }),
          JSON.stringify({ status: 'processing' }),
        ],
      );
    }

    return rows[0] ?? null;
  });
  if (!claimed) return;

  // Safaricom supplies its conversation IDs in the acknowledgement. Keep the
  // submitted ID separately so operations can trace a request if the acknowledgement is lost.
  const recordRequestId = async (requestId: string): Promise<void> => {
    await withAdminDb((db) =>
      db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, new_values)
         VALUES ($1, NULL, 'vendorPayment.submit', 'vendor_payment', $2, $3)`,
        [claimed.group_id, id, JSON.stringify({ requestId })],
      ),
    );
  };

  let detail: string | undefined;
  try {
    const amount = parseFloat(claimed.amount);
    let originatorConversationId: string;
    let conversationId: string;
    let responseCode: string;
    let responseDescription: string;

    if (claimed.channel === 'b2c') {
      const { initiateB2C } = await import('./daraja.service');
      const res = await initiateB2C({
        phone: claimed.payee_phone!,
        amount,
        commandId: claimed.pay_to_pochi ? 'BusinessPayToPochi' : 'BusinessPayment',
        occasion: `Vendor payment — ${claimed.payee_name}`.slice(0, 100),
        remarks: `Vendor payment — ${claimed.payee_name}`.slice(0, 100),
        recordRequestId,
      });
      originatorConversationId = res.originatorConversationId;
      conversationId = res.conversationId;
      responseCode = res.responseCode;
      responseDescription = res.responseDescription;
    } else {
      const { initiateB2B } = await import('./daraja.service');
      const res = await initiateB2B({
        amount,
        receiverShortcode: claimed.payee_shortcode!,
        receiverIdentifier: claimed.b2b_command === 'BusinessBuyGoods' ? '2' : '4',
        commandId: claimed.b2b_command ?? 'BusinessPayBill',
        accountReference: claimed.payee_account!.slice(0, 20),
        remarks: `Vendor payment — ${claimed.payee_name}`.slice(0, 100),
        recordRequestId,
      });
      originatorConversationId = res.originatorConversationId;
      conversationId = res.conversationId;
      responseCode = res.responseCode;
      responseDescription = res.responseDescription;
    }

    if (responseCode !== '0' || !originatorConversationId?.trim() || !conversationId?.trim()) {
      detail =
        responseCode === '0'
          ? 'Safaricom acknowledgement incomplete'
          : providerFailure(responseCode, responseDescription);
      throw new Error('Unconfirmed vendor payment');
    }
    detail = 'Safaricom acknowledged the request but local processing failed';
    await withAdminDb((db) =>
      db.query(
        `UPDATE vendor_payments SET originator_conversation_id = $2, daraja_conversation_id = $3 WHERE id = $1`,
        [claimed.id, originatorConversationId, conversationId],
      ),
    );
    // Best-effort watchdog (B2C_DISBURSEMENT_AUDIT.md C5, extended to vendor
    // payments — see disbursements.service.ts's dispatchDisbursement for the
    // identical pattern). Never blocks/fails a dispatch that already succeeded.
    await triggerDisbursementWatchdog({ kind: 'vendor_payment', rowId: claimed.id });
  } catch (error) {
    const reason = (detail ?? dispatchFailure(error)) + '. Do not resend. Verify with Safaricom.';
    await withAdminDb((db) =>
      db.query("UPDATE vendor_payments SET status='timed_out',failure_reason=$2 WHERE id=$1 AND status='processing'", [
        id,
        reason,
      ]),
    );
    logger.error('[vendor-payments] outcome unknown', { vendorPaymentId: id, reason });
  }
}
