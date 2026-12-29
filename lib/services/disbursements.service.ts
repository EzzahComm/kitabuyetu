import { hasCurrentKitabuPlan } from '@/lib/billing/subscription-window';
/**
 * Unified B2C disbursement spine (payment architecture; closes
 * B2C_DISBURSEMENT_AUDIT.md blockers C1-C5).
 *
 * This is the ONLY path that may call Daraja B2C. Every real-money payout —
 * loan disbursement today, any future group→member payout — goes through
 * initiateDisbursement(). No caller reaches lib/services/mpesa.service.ts's
 * initiateB2C() directly.
 *
 * Pipeline: validate → reserve funds (accounts.reserved_amount) → maker-checker
 * gate (parks pending_approval above the group's threshold) → dispatch (Daraja,
 * outside any DB transaction) → settle on callback (lib/services/mpesa.service.ts
 * handleB2CResult calls releaseDisbursementReservation, which this module does
 * not duplicate — one settlement path, not two).
 *
 * Idempotency (C2): callers supply an idempotency key (the API layer derives
 * one from the Idempotency-Key header); (group_id, idempotency_key) is
 * UNIQUE, and a repeated call with the same key returns the existing row
 * instead of a second real payout — regardless of what state that row is in.
 */
import { DEFAULT_MIN_WITHDRAWAL_KES } from '@/types/enums';
import { withDb, withTransaction, withAdminDb, type TenantContext } from '@/lib/db';
import { NotFoundError, ValidationError, ForbiddenError } from '@/lib/utils/errors';
import { logger } from '@/lib/logger';
import { normalizePhone } from '@/lib/utils/phone';
import { getEffectiveThreshold } from './approval-policy.service';
import { triggerDisbursementWatchdog } from '@/lib/queue/qstash';
import { resolveMemberPayoutRecipient } from './member-balances.service';

export type PayoutPurpose = 'savings_withdrawal' | 'merry_go_round' | 'other';
export type PayoutMethod = 'mpesa';

/** A member disbursement (migration 218). Workflow and office rules live in member-payouts.service.ts. */
export interface MemberPayoutSpec {
  memberId: string;
  purpose: PayoutPurpose;
  description: string;
  notes?: string | null;
  paymentMethod: PayoutMethod;
  payToPochi?: boolean;
  /** The initiator's live office — re-verified by the migration-218 trigger. */
  initiatorRole: 'chairperson' | 'secretary';
}

export interface InitiateDisbursementInput {
  welfareRequestId?: string;
  loanId?: string;
  /**
   * Group → member disbursement (migration 218). When set, the phone is
   * ALWAYS the member's registered number (resolved inside the transaction)
   * — `phone` is ignored, so a payout can never be redirected to another
   * number — and the row always parks pending the treasurer's approval.
   */
  member?: MemberPayoutSpec;
  /** Required unless `member` is set. */
  phone?: string;
  amount: number;
  commandId?: 'BusinessPayment' | 'SalaryPayment' | 'PromotionPayment';
  occasion: string;
  idempotencyKey: string;
}

export interface DisbursementRow {
  welfare_request_id?: string | null;
  id: string;
  group_id: string;
  loan_id: string | null;
  member_id: string | null;
  group_membership_id: string | null;
  payout_purpose: PayoutPurpose | null;
  purpose_description: string | null;
  notes: string | null;
  command_id: string;
  payment_method: PayoutMethod | null;
  payment_reference: string | null;
  initiated_by_role: string | null;
  journal_entry_id: string | null;
  reference: string;
  cash_account_id: string;
  phone: string;
  amount: string;
  status: string;
  requires_approval: boolean;
  initiated_by: string;
  approved_by: string | null;
  mpesa_receipt_number: string | null;
  failure_reason: string | null;
  created_at: Date;
}

// A phone-only instruction has no membership or treasurer/platform approval trail.
// Keep the legacy route available for approved loans and outside the pilot.
function requirePilotWorkflow(groupId: string) {
  const groups = [process.env.MPESA_MEMBER_PAYOUT_LIVE_GROUP_IDS, process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS];
  if (groups.some((list) => list?.split(',').some((id) => id.trim() === groupId))) {
    throw new ForbiddenError('Use the member payout approval workflow for this group');
  }
}

export const disbursementsService = {
  /**
   * Validates + reserves funds + either dispatches immediately (single
   * control, under threshold) or parks pending_approval (funds stay
   * reserved while awaiting a second officer). Returns the row either way.
   */
  async initiateDisbursement(
    ctx: TenantContext,
    input: InitiateDisbursementInput,
  ): Promise<DisbursementRow & { needsApproval: boolean }> {
    if (!(input.amount > 0)) throw new ValidationError('Amount must be positive');
    if (!input.idempotencyKey || input.idempotencyKey.length > 128) {
      throw new ValidationError('A valid idempotency key is required');
    }
    if (input.member && input.member.paymentMethod !== 'mpesa') {
      throw new ValidationError('Member disbursements require M-Pesa');
    }
    if (input.member && input.loanId) {
      throw new ValidationError('A disbursement is either a loan disbursement or a member payout, not both');
    }
    if (!input.member && !input.loanId) requirePilotWorkflow(ctx.groupId);
    if (!input.member && !input.phone) throw new ValidationError('A recipient phone is required');

    const { row, alreadyExisted } = await withTransaction(ctx, async (db) => {
      // Idempotency (C2): the same key for this group always returns the
      // same logical result, no matter how many times it's replayed.
      const { rows: existing } = await db.query<DisbursementRow>(
        `SELECT * FROM disbursement_requests WHERE group_id = $1 AND idempotency_key = $2`,
        [ctx.groupId, input.idempotencyKey],
      );
      if (existing[0]) return { row: existing[0], alreadyExisted: true };
      if (!Number.isFinite(input.amount) || input.amount < DEFAULT_MIN_WITHDRAWAL_KES) {
        throw new ValidationError(`Minimum amount is KES ${DEFAULT_MIN_WITHDRAWAL_KES}`);
      }

      // Loan-linked payout: gate on approval status (fixes the pre-existing
      // defect where a rejected/already-disbursed loan could still be paid).
      if (input.loanId) {
        const { rows: loanRows } = await db.query<{ status: string; principal_amount: string; phone: string | null }>(
          `SELECT l.status, l.principal_amount, m.phone
             FROM loans l
             JOIN group_members gm ON gm.group_id = l.group_id AND gm.member_id = l.member_id AND gm.status = 'active'
             JOIN members m ON m.id = gm.member_id AND m.is_active
            WHERE l.id = $1 AND l.group_id = $2 FOR UPDATE OF l`,
          [input.loanId, ctx.groupId],
        );
        if (!loanRows[0]) throw new NotFoundError('Loan', input.loanId);
        if (loanRows[0].status !== 'approved') {
          throw new ValidationError(`Only approved loans can be disbursed (current status: ${loanRows[0].status})`);
        }
        const { principal_amount, phone } = loanRows[0];
        if (input.amount !== Number(principal_amount)) {
          throw new ValidationError('Disbursement amount must match the approved loan principal');
        }
        if (!phone || !input.phone || normalizePhone(input.phone) !== normalizePhone(phone)) {
          throw new ValidationError('Disbursement must go to the borrower’s registered phone');
        }
        const { rowCount } = await db.query(
          `SELECT 1 FROM disbursement_requests
            WHERE loan_id = $1 AND group_id = $2
              AND status IN ('pending_approval', 'approved', 'dispatched', 'completed', 'timed_out', 'reconciled')
            LIMIT 1`,
          [input.loanId, ctx.groupId],
        );
        if (rowCount) throw new ValidationError('This loan already has a disbursement awaiting a confirmed outcome');
      }

      // Balance check (C1): lock the group's cash account, require the
      // amount to fit within available = balance - reserved_amount. Routed
      // through lock_group_cash_account() (migration 100, SECURITY DEFINER)
      // — a plain SELECT ... FOR UPDATE here would also be checked against
      // accounts_update's is_system RLS policy (every real account is
      // is_system = true) even though this never issues a write itself.
      if (input.member && input.member.paymentMethod !== 'mpesa') {
        throw new ValidationError('Disbursements are M-Pesa-only.');
      }
      const { rows: acctRows } = await db.query<{ id: string; balance: string; reserved_amount: string }>(
        `SELECT * FROM lock_group_cash_account($1, '1001')`,
        [ctx.groupId],
      );
      if (!acctRows[0]) throw new ValidationError('Group has no active Cash/M-Pesa account (1001) to disburse from');
      const cashAccountId = acctRows[0].id;
      const available = parseFloat(acctRows[0].balance) - parseFloat(acctRows[0].reserved_amount);
      if (input.amount > available) {
        throw new ValidationError(`Insufficient available balance (KES ${available.toFixed(2)} available)`);
      }

      // Member payout: resolve the recipient AFTER the cash lock above — that
      // lock serializes every disbursement in the group, so the withdrawable-
      // savings check below can't be raced by a concurrent withdrawal.
      let recipient: Awaited<ReturnType<typeof resolveMemberPayoutRecipient>> = null;
      if (input.member) {
        recipient = await resolveMemberPayoutRecipient(db, ctx.groupId, input.member.memberId);
        if (!recipient) throw new NotFoundError('Active group member', input.member.memberId);
        if (!recipient.phone && input.member.paymentMethod === 'mpesa') {
          throw new ValidationError(`${recipient.fullName} has no registered phone number to pay to`);
        }
        if (input.member.purpose === 'savings_withdrawal' && input.amount > recipient.withdrawableSavings) {
          throw new ValidationError(
            `Amount exceeds ${recipient.fullName}'s withdrawable savings (KES ${recipient.withdrawableSavings.toFixed(2)})`,
          );
        }
        const { assertMemberPayoutAvailable } = await import('./member-payout-b2c-pilot.service');
        assertMemberPayoutAvailable(ctx.groupId, input.amount, recipient.phone);
      }
      const phone = input.member ? (recipient?.phone ?? '') : (input.phone as string);

      // Maker-checker threshold (C3).
      const threshold = await getEffectiveThreshold(db, 'group_disbursement_threshold', { groupId: ctx.groupId });
      // A member disbursement always waits for the treasurer (and then Kitabu
      // Yetu) — member-payouts.service.ts owns those stages.
      const requiresApproval = !!input.member || input.amount > threshold;

      // Reserve (C1/C4): earmark the funds now, before Daraja is ever called
      // — including during the approval-pending window, so a second pending
      // request can't also pass the balance check against the same cash.
      // adjust_account_reserved_amount() (migration 100, SECURITY DEFINER) —
      // see the lock above for why a direct UPDATE needs it too.
      await db.query(`SELECT adjust_account_reserved_amount($1, $2)`, [cashAccountId, input.amount.toFixed(2)]);

      const { rows: inserted } = await db.query<DisbursementRow>(
        `INSERT INTO disbursement_requests
           (idempotency_key, group_id, loan_id, cash_account_id, phone, amount,
            command_id, occasion, status, requires_approval, initiated_by,
            member_id, group_membership_id, payout_purpose, purpose_description, notes,
            payment_method, payment_reference, initiated_by_role,welfare_request_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         RETURNING *`,
        [
          input.idempotencyKey,
          ctx.groupId,
          input.loanId ?? null,
          cashAccountId,
          phone,
          input.amount.toFixed(2),
          input.member?.payToPochi ? 'BusinessPayToPochi' : (input.commandId ?? 'BusinessPayment'),
          input.occasion,
          requiresApproval ? 'pending_approval' : 'approved',
          requiresApproval,
          ctx.userId,
          recipient?.memberId ?? null,
          recipient?.groupMembershipId ?? null,
          input.member?.purpose ?? null,
          input.member?.description ?? null,
          input.member?.notes ?? null,
          input.member?.paymentMethod ?? null,
          null,
          input.member?.initiatorRole ?? null,
          input.welfareRequestId ?? null,
        ],
      );
      const disbursement = inserted[0];

      // Record audit log for disbursement initiation
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'disbursement.initiate',
          'disbursement',
          disbursement.id,
          null,
          JSON.stringify({
            amount: disbursement.amount,
            status: disbursement.status,
            requires_approval: disbursement.requires_approval,
            loan_id: disbursement.loan_id,
            member_id: disbursement.member_id ?? null,
            payout_purpose: disbursement.payout_purpose ?? null,
            command_id: disbursement.command_id,
            payment_method: disbursement.payment_method ?? null,
            reference: disbursement.reference,
          }),
        ],
      );

      return { row: disbursement, alreadyExisted: false };
    });

    // Dispatch happens OUTSIDE the transaction — the Daraja call is a network
    // request and must not hold a Postgres row lock for its duration.
    if (!alreadyExisted && row.status === 'approved') {
      await dispatchDisbursement(row.id);
    }

    const fresh = await this.getById(ctx, row.id);
    return { ...fresh, needsApproval: fresh.requires_approval && fresh.status === 'pending_approval' };
  },

  /** Second-officer approval (maker-checker) — approver ≠ initiator. */
  async approve(ctx: TenantContext, id: string): Promise<DisbursementRow> {
    const row = await withTransaction(ctx, async (db) => {
      const { rows } = await db.query<DisbursementRow>(
        `SELECT * FROM disbursement_requests
         WHERE  id = $1 AND group_id = $2 AND status = 'pending_approval'
         FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Pending disbursement', id);
      assertNotMemberPayout(rows[0]);
      if (!rows[0].loan_id) requirePilotWorkflow(ctx.groupId);
      if (rows[0].initiated_by === ctx.userId) {
        throw new ForbiddenError('Maker-checker: the initiator cannot approve their own disbursement');
      }

      const prev = rows[0];
      const { rows: updated } = await db.query<DisbursementRow>(
        `UPDATE disbursement_requests
         SET    status = 'approved', approved_by = $2, approved_at = NOW()
         WHERE  id = $1 RETURNING *`,
        [id, ctx.userId],
      );
      const disbursement = updated[0];

      // Record audit log for disbursement approval
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'disbursement.approve',
          'disbursement',
          id,
          JSON.stringify({ status: prev.status }),
          JSON.stringify({ status: disbursement.status }),
        ],
      );

      return disbursement;
    });

    await dispatchDisbursement(row.id);
    return this.getById(ctx, row.id);
  },

  /** Reject a pending disbursement — releases the reservation. */
  async reject(ctx: TenantContext, id: string, reason: string): Promise<DisbursementRow> {
    return withTransaction(ctx, async (db) => {
      const { rows: existing } = await db.query<DisbursementRow>(
        `SELECT * FROM disbursement_requests
         WHERE  id = $1 AND group_id = $2 AND status = 'pending_approval'
         FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!existing[0]) throw new NotFoundError('Pending disbursement', id);
      assertNotMemberPayout(existing[0]);

      const prev = existing[0];

      await db.query(
        // String-negate rather than parseFloat/re-serialize, to avoid any
        // float round-trip on a currency value.
        `SELECT adjust_account_reserved_amount($1, $2)`,
        [prev.cash_account_id, `-${prev.amount}`],
      );
      const { rows: updated } = await db.query<DisbursementRow>(
        `UPDATE disbursement_requests
         SET    status = 'rejected', rejected_by = $2, rejected_at = NOW(), rejection_reason = $3
         WHERE  id = $1 RETURNING *`,
        [id, ctx.userId, reason],
      );
      const disbursement = updated[0];

      // Record audit log for disbursement rejection
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'disbursement.reject',
          'disbursement',
          id,
          JSON.stringify({ status: prev.status }),
          JSON.stringify({ status: disbursement.status, reason }),
        ],
      );

      return disbursement;
    });
  },

  async getById(ctx: TenantContext, id: string): Promise<DisbursementRow> {
    return withDb(ctx, async (db) => {
      const { rows } = await db.query<DisbursementRow>(
        `SELECT * FROM disbursement_requests WHERE id = $1 AND group_id = $2`,
        [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Disbursement', id);
      return rows[0];
    });
  },

  async list(
    ctx: TenantContext,
    params: {
      page: number;
      limit: number;
      status?: string;
      kind?: 'loan' | 'member_payout';
      memberId?: string;
      initiatedBy?: string;
      from?: string;
      to?: string;
    },
  ) {
    return withDb(ctx, async (db) => {
      const conds: string[] = ['dr.group_id = $1'];
      const vals: unknown[] = [ctx.groupId];
      let i = 2;
      if (params.status) {
        conds.push(`dr.status = $${i++}`);
        vals.push(params.status);
      }
      if (params.kind === 'member_payout') conds.push('dr.member_id IS NOT NULL');
      if (params.kind === 'loan') conds.push('dr.loan_id IS NOT NULL');
      if (params.memberId) {
        conds.push(`dr.member_id = $${i++}`);
        vals.push(params.memberId);
      }
      if (params.initiatedBy) {
        conds.push(`dr.initiated_by = $${i++}`);
        vals.push(params.initiatedBy);
      }
      if (params.from) {
        conds.push(`dr.created_at >= $${i++}::date`);
        vals.push(params.from);
      }
      if (params.to) {
        conds.push(`dr.created_at < ($${i++}::date + 1)`);
        vals.push(params.to);
      }
      const where = conds.join(' AND ');
      const offset = (params.page - 1) * params.limit;

      const {
        rows: [{ count }],
      } = await db.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM disbursement_requests dr WHERE ${where}`,
        vals,
      );
      const { rows } = await db.query(
        `SELECT dr.*, l.principal_amount, m.first_name || ' ' || m.last_name AS borrower_name,
                pm.first_name || ' ' || pm.last_name AS recipient_name, pgm.membership_no AS recipient_membership_no,
                im.first_name || ' ' || im.last_name AS initiated_by_name,
                am.first_name || ' ' || am.last_name AS approved_by_name
         FROM   disbursement_requests dr
         LEFT JOIN loans l    ON l.id = dr.loan_id
         LEFT JOIN members m  ON m.id = l.member_id
         LEFT JOIN members pm ON pm.id = dr.member_id
         LEFT JOIN group_members pgm ON pgm.id = dr.group_membership_id
         LEFT JOIN members im ON im.id = dr.initiated_by
         LEFT JOIN members am ON am.id = dr.approved_by
         WHERE  ${where}
         ORDER  BY dr.created_at DESC
         LIMIT  $${i} OFFSET $${i + 1}`,
        [...vals, params.limit, offset],
      );
      return {
        items: rows,
        total: parseInt(count, 10),
        page: params.page,
        pageSize: params.limit,
        totalPages: Math.ceil(parseInt(count, 10) / params.limit),
      };
    });
  },
};

/**
 * Member disbursements are decided by the treasurer and then Kitabu Yetu
 * (member-payouts.service.ts), never by this generic second-officer path —
 * otherwise any payouts.manage holder could bypass both stages.
 */
function assertNotMemberPayout(row: DisbursementRow): void {
  if (row.member_id) {
    throw new ForbiddenError('Member disbursements are approved by the treasurer and Kitabu Yetu, not here');
  }
}

/**
 * Stuck-payout monitor (B2C audit C5/F13): a 'dispatched' row older than the
 * threshold means Safaricom accepted the request but no result callback has
 * arrived. Safaricom's B2C API offers no generic "query by conversation ID"
 * without a receipt, so this cannot auto-resolve the ambiguity — what it CAN
 * do is guarantee the money never sits in an unknown state *silently*. Every
 * stuck row is logged (the paging signal) so a human reconciles it against
 * the daily Safaricom settlement report, per the audit's §11 recommendation.
 *
 * Also surfaces unreconciled 'timed_out' rows (the disbursement watchdog's
 * own terminal state — lib/services/disbursement-watchdog.service.ts). This
 * is required, not cosmetic: the moment the watchdog flips a row out of
 * 'dispatched', it would otherwise silently vanish from this — the only
 * existing mechanism anything queries for stuck payouts — trading "stuck
 * forever, silently" for "resolved status, but now invisible to the one
 * monitor that exists". A 'timed_out' row keeps paging every run until a
 * human sets reconciled_at, same as a still-'dispatched' row keeps paging
 * until it resolves.
 */
export async function findStuckDisbursements(): Promise<{
  count: number;
  samples: { id: string; groupId: string; amount: string; ageMinutes: number }[];
}> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      amount: string;
      age_minutes: number;
    }>(
      `SELECT id, group_id, amount,
              EXTRACT(EPOCH FROM (NOW() - dispatched_at)) / 60 AS age_minutes
       FROM   disbursement_requests
       WHERE  (status = 'dispatched'
                AND dispatched_at <= NOW() - INTERVAL '10 minutes')
          OR  (status = 'timed_out' AND reconciled_at IS NULL)
       ORDER  BY dispatched_at ASC
       LIMIT  20`,
    );
    const samples = rows.map((r) => ({
      id: r.id,
      groupId: r.group_id,
      amount: r.amount,
      ageMinutes: Math.round(Number(r.age_minutes)),
    }));
    if (samples.length > 0) {
      logger.error('[disbursements] stuck B2C payouts — no result callback received', {
        count: samples.length,
        samples: samples.slice(0, 5),
      });
    }
    return { count: samples.length, samples };
  });
}

/**
 * Fires the Daraja B2C call for an 'approved' row and flips it to
 * 'dispatched'. Idempotent against races: only a row still in 'approved'
 * transitions, so a concurrent reconciliation sweep or duplicate approval
 * can never dispatch twice. Dispatch errors leave the reservation in place
 * because a transport or persistence failure can happen after provider acceptance.
 */
export async function dispatchDisbursement(id: string): Promise<void> {
  const claimed = await withAdminDb(async (db) => {
    const { rows } = await db.query<{
      id: string;
      group_id: string;
      loan_id: string | null;
      phone: string;
      amount: string;
      command_id: string;
      occasion: string;
      initiated_by: string;
    }>(
      `UPDATE disbursement_requests
       SET    status = 'dispatched', dispatched_at = NOW()
       WHERE  id = $1 AND status = 'approved' AND member_id IS NULL AND ${hasCurrentKitabuPlan('disbursement_requests.group_id')}
       RETURNING id, group_id, loan_id, phone, amount, command_id, occasion,
                 initiated_by`,
      [id],
    );
    return rows[0] ?? null;
  });
  if (!claimed) return; // already dispatched, or not in a dispatchable state

  try {
    const { initiateB2C } = await import('./mpesa.service');
    await initiateB2C({
      phone: claimed.phone,
      amount: parseFloat(claimed.amount),
      occasion: claimed.occasion,
      commandId: claimed.command_id as 'BusinessPayment' | 'SalaryPayment' | 'PromotionPayment',
      groupId: claimed.group_id,
      loanId: claimed.loan_id ?? undefined,
      disbursedBy: claimed.initiated_by,
      disbursementRequestId: claimed.id,
    });

    // Record audit log for disbursement dispatch
    await withAdminDb((db) =>
      db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          claimed.group_id,
          null, // System-triggered dispatch, no user actor
          'disbursement.dispatch',
          'disbursement',
          claimed.id,
          JSON.stringify({ status: 'approved' }),
          JSON.stringify({ status: 'dispatched' }),
        ],
      ),
    );
  } catch {
    logger.error('[disbursements] dispatch outcome is unknown', { disbursementId: id });
    await withAdminDb((db) =>
      db.query(
        `UPDATE disbursement_requests
            SET failure_reason = 'Dispatch outcome is unknown. Reconcile with M-Pesa before retrying.'
          WHERE id = $1 AND status = 'dispatched'`,
        [id],
      ),
    );
  }

  await triggerDisbursementWatchdog({ kind: 'disbursement', rowId: claimed.id });
}
