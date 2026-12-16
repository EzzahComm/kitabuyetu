import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { NotFoundError, ValidationError, ForbiddenError, ConflictError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';
import { postTemplatedJournal } from './posting-templates.service';
import { resolveFundingPlan } from './funding-sources.service';
import { getEffectiveLoanTerms } from './loan-policy.service';
import { applyDisbursementCharges, applyOverdueCharges } from './loan-charges.service';
import { SMS_EVENTS } from '@/lib/sms/events';
import { recordActivityInTx, ActivityEventType } from '@/lib/notifications';
import { logger } from '@/lib/logger';
import type { Loan, LoanRepayment, PaginatedResult } from '@/types/db.types';
import type {
  ApplyLoanInput,
  ApproveLoanInput,
  RejectLoanInput,
  DisburseLoanInput,
  MarkDefaultedInput,
  WriteOffLoanInput,
  RecordRepaymentInput,
  LoanQueryInput,
} from '@/lib/validators/loan.schema';

// pg decodes DATE at local midnight. Preserve its calendar day when JSON serializes
// the response in UTC. Actual timestamps such as disbursed_at already represent instants.
function calendarDate(date: Date): Date {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function loanDates<T extends Loan>(loan: T) {
  return {
    ...loan,
    disbursement_date: loan.disbursement_date && calendarDate(loan.disbursement_date),
    next_payment_date: loan.next_payment_date && calendarDate(loan.next_payment_date),
  };
}

function repaymentDates<T extends LoanRepayment>(repayment: T) {
  return {
    ...repayment,
    due_date: calendarDate(repayment.due_date),
    payment_date: repayment.payment_date && calendarDate(repayment.payment_date),
  };
}

export const loansService = {
  async list(ctx: TenantContext, params: LoanQueryInput): Promise<PaginatedResult<Loan & { member_name: string }>> {
    return withDb(ctx, async (client) => {
      const { page, limit, status, from, to, sortDir } = params;
      const memberId = ctx.role === 'member' ? ctx.userId : params.memberId;
      const offset = (page - 1) * limit;
      const conditions: string[] = ['l.group_id = $1'];
      const values: unknown[] = [ctx.groupId];
      let idx = 2;

      if (memberId) {
        conditions.push(`l.member_id = $${idx++}`);
        values.push(memberId);
      }
      if (status) {
        conditions.push(`l.status = $${idx++}`);
        values.push(status);
      }
      if (from) {
        conditions.push(`l.created_at::date >= $${idx++}`);
        values.push(from);
      }
      if (to) {
        conditions.push(`l.created_at::date <= $${idx++}`);
        values.push(to);
      }

      const where = conditions.join(' AND ');
      const [{ rows: countRows }, { rows }] = await Promise.all([
        client.query<{ count: string }>(`SELECT COUNT(*) AS count FROM loans l WHERE ${where}`, values),
        client.query<Loan & { member_name: string }>(
          `SELECT l.*, m.first_name || ' ' || m.last_name AS member_name
           FROM loans l JOIN members m ON m.id = l.member_id
           WHERE ${where}
           ORDER BY l.created_at ${sortDir === 'asc' ? 'ASC' : 'DESC'}
           LIMIT $${idx} OFFSET $${idx + 1}`,
          [...values, limit, offset],
        ),
      ]);
      const total = parseInt(countRows[0].count, 10);
      return { items: rows.map(loanDates), total, page, pageSize: limit, totalPages: Math.ceil(total / limit) };
    });
  },

  /**
   * Next N unpaid installments due across every active loan in the group,
   * soonest first — the dashboard's "Upcoming Loan Repayments" card
   * (SIMPLIFICATION_AND_RBAC_AUDIT.md §4: no group-wide aggregation existed
   * before this; `loan_repayments` itself is a real, DB-trigger-generated
   * schedule per loan, so this is a straightforward cross-loan query, not a
   * new amortization computation).
   */
  async listUpcomingRepayments(ctx: TenantContext, limit = 5): Promise<(LoanRepayment & { member_name: string })[]> {
    return withDb(ctx, async (client) => {
      const { rows } = await client.query<LoanRepayment & { member_name: string }>(
        `SELECT lr.*, m.first_name || ' ' || m.last_name AS member_name
         FROM loan_repayments lr
         JOIN members m ON m.id = lr.member_id
         WHERE lr.group_id = $1 AND lr.status = 'pending'${ctx.role === 'member' ? ' AND lr.member_id = $3' : ''}
         ORDER BY lr.due_date ASC
         LIMIT $2`,
        ctx.role === 'member' ? [ctx.groupId, limit, ctx.userId] : [ctx.groupId, limit],
      );
      return rows.map(repaymentDates);
    });
  },

  async getById(
    ctx: TenantContext,
    id: string,
  ): Promise<Loan & { member_name: string; member_phone: string; schedule: LoanRepayment[] }> {
    return withDb(ctx, async (client) => {
      const { rows: loanRows } = await client.query<Loan & { member_name: string; member_phone: string }>(
        `SELECT l.*, m.first_name || ' ' || m.last_name AS member_name, m.phone AS member_phone
         FROM loans l JOIN members m ON m.id = l.member_id
         WHERE l.id = $1 AND l.group_id = $2${ctx.role === 'member' ? ' AND l.member_id = $3' : ''}`,
        ctx.role === 'member' ? [id, ctx.groupId, ctx.userId] : [id, ctx.groupId],
      );
      if (!loanRows[0]) throw new NotFoundError('Loan', id);

      const { rows: schedule } = await client.query<LoanRepayment>(
        `SELECT * FROM loan_repayments
         WHERE loan_id = $1 ORDER BY installment_number ASC`,
        [id],
      );
      return { ...loanDates(loanRows[0]), schedule: schedule.map(repaymentDates) };
    });
  },

  async apply(ctx: TenantContext, data: ApplyLoanInput): Promise<Loan> {
    return withTransaction(ctx, async (client) => {
      // Borrower must hold an active membership in THIS group (§5); the
      // membership id is stamped on the loan (§6a). The guarantor, when
      // named, must be an active member of the same group too.
      // The borrower is data.memberId when an officer applies on someone's
      // behalf (route-gated on loans.approve), otherwise the caller.
      const borrowerId = data.memberId ?? ctx.userId;
      const { membershipId } = await assertActiveMembership(client, ctx.groupId, borrowerId);
      if (data.guarantorId) {
        await assertActiveMembership(client, ctx.groupId, data.guarantorId);
      }

      // A member cannot have two active loans simultaneously
      const { rows: active } = await client.query<{ id: string }>(
        `SELECT id FROM loans
         WHERE group_id = $1 AND member_id = $2
           AND status IN ('approved','disbursed','active')
         LIMIT 1`,
        [ctx.groupId, borrowerId],
      );
      if (active[0]) {
        throw new ValidationError(
          borrowerId === ctx.userId ? 'You already have an active loan' : 'This member already has an active loan',
        );
      }

      // The group's resolved loan policy decides flat vs reducing balance.
      // Until now NOTHING read it on the write path: getEffectiveLoanTerms had
      // zero callers, so `loans.interest_method` always took the column default
      // of 'reducing_balance' while the policy (platform default: 'flat') was
      // shown to the officer on the form as "Group default 10% (flat)". The
      // form told the truth about the policy and the database then ignored it.
      //
      // That is why the four live THE FIONA'S loans were written as
      // reducing_balance and had to be corrected to flat by hand on
      // 2026-08-16. Reading the policy here is what stops that recurring.
      const policyTerms = await getEffectiveLoanTerms(client, {
        organizationId: ctx.organizationId ?? null,
        groupId: ctx.groupId,
      });

      // Term options ARE enforced, unlike the rate, which stays advisory per
      // the long-standing product decision recorded in loan-policy.service.ts.
      // The difference is deliberate: a rate is a number an officer may have a
      // good reason to vary, whereas the group has declared it offers loans of
      // exactly these lengths. A dropdown alone would not hold — the API is
      // reachable without the form.
      //
      // Applies ONLY to new applications. import.service.ts intentionally does
      // NOT check this: a historical loan book legitimately contains terms the
      // group no longer offers, and rejecting them would make it impossible to
      // record what actually happened.
      if (policyTerms.termOptions?.length && !policyTerms.termOptions.includes(data.loanTermMonths)) {
        throw new ValidationError(
          `This group lends for ${policyTerms.termOptions.join(', ')} months — ${data.loanTermMonths} is not offered`,
        );
      }

      const { rows } = await client.query<Loan>(
        `INSERT INTO loans
           (group_id, member_id, group_membership_id, principal_amount, interest_rate,
            loan_term_months, repayment_frequency, interest_method, purpose, guarantor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          ctx.groupId,
          borrowerId,
          membershipId,
          data.principalAmount.toFixed(2),
          data.interestRate.toFixed(2),
          data.loanTermMonths,
          // Defaulted here rather than relying on the column default so the
          // value the caller gets back always states the cadence explicitly.
          data.repaymentFrequency ?? 'monthly',
          policyTerms.interestMethod,
          data.purpose ?? null,
          data.guarantorId ?? null,
        ],
      );

      const loan = rows[0];
      await writeAuditLog(client, ctx, 'loan.apply', loan.id, undefined, {
        principal_amount: loan.principal_amount,
        interest_rate: loan.interest_rate,
        loan_term_months: loan.loan_term_months,
        interest_method: loan.interest_method,
        status: loan.status,
      });

      await recordActivityInTx(client, {
        type: ActivityEventType.LOAN_CREATED,
        dedupKey: `loan:${loan.id}:created`,
        group: { id: ctx.groupId, name: '' },
        actor: { userId: ctx.userId },
        transaction: {
          id: loan.id,
          type: 'Loan',
          amount: parseFloat(loan.principal_amount),
          currency: 'KES',
          status: 'pending',
        },
      });

      return loanDates(loan);
    });
  },

  async approve(ctx: TenantContext, id: string, _data: ApproveLoanInput): Promise<Loan> {
    return withTransaction(ctx, async (client) => {
      const { rows: existing } = await client.query<Loan>(`SELECT * FROM loans WHERE id = $1 AND group_id = $2`, [
        id,
        ctx.groupId,
      ]);
      if (!existing[0]) throw new NotFoundError('Loan', id);
      if (existing[0].status !== 'pending') {
        throw new ValidationError(`Cannot approve a loan with status '${existing[0].status}'`);
      }

      const prev = existing[0];
      const { rows } = await client.query<Loan>(
        `UPDATE loans SET status = 'approved', approved_by = $1, approved_at = NOW()
         WHERE id = $2 RETURNING *`,
        [ctx.userId, id],
      );

      const updated = rows[0];
      await writeAuditLog(client, ctx, 'loan.approve', id, { status: prev.status }, { status: updated.status });

      // Emit event for trigger engine (best-effort, never throws)
      const { emitBusinessEvent } = await import('@/lib/sms/trigger-engine');
      await emitBusinessEvent({
        eventType: SMS_EVENTS.LOAN_APPROVED,
        eventId: updated.id,
        groupId: ctx.groupId,
        payload: {
          amount: parseFloat(updated.principal_amount),
          memberId: updated.member_id,
          principalAmount: parseFloat(updated.principal_amount),
          termMonths: String(updated.loan_term_months),
        },
        actorId: ctx.userId,
      }).catch((err) =>
        logger.warn('[loans] event emit failed', { loanId: updated.id, error: (err as Error).message }),
      );

      await recordActivityInTx(client, {
        type: ActivityEventType.LOAN_APPROVED,
        dedupKey: `loan:${updated.id}:approved`,
        group: { id: ctx.groupId, name: '' },
        actor: { userId: ctx.userId },
        transaction: {
          id: updated.id,
          type: 'Loan',
          amount: parseFloat(updated.principal_amount),
          currency: 'KES',
          status: 'approved',
        },
      });

      return loanDates(updated);
    });
  },

  async reject(ctx: TenantContext, id: string, data: RejectLoanInput): Promise<Loan> {
    return withTransaction(ctx, async (client) => {
      const { rows: existing } = await client.query<Loan>(`SELECT * FROM loans WHERE id = $1 AND group_id = $2`, [
        id,
        ctx.groupId,
      ]);
      if (!existing[0]) throw new NotFoundError('Loan', id);
      if (!['pending', 'approved'].includes(existing[0].status)) {
        throw new ValidationError(`Cannot reject a loan with status '${existing[0].status}'`);
      }

      const prev = existing[0];
      const { rows } = await client.query<Loan>(
        `UPDATE loans
         SET status = 'rejected', rejected_by = $1, rejected_at = NOW(), rejection_reason = $2
         WHERE id = $3 RETURNING *`,
        [ctx.userId, data.reason, id],
      );

      const updated = rows[0];
      await writeAuditLog(
        client,
        ctx,
        'loan.reject',
        id,
        { status: prev.status },
        { status: updated.status, reason: data.reason },
      );

      // Emit event for trigger engine (best-effort, never throws)
      const { emitBusinessEvent } = await import('@/lib/sms/trigger-engine');
      await emitBusinessEvent({
        eventType: SMS_EVENTS.LOAN_DECLINED,
        eventId: updated.id,
        groupId: ctx.groupId,
        payload: {
          amount: parseFloat(updated.principal_amount),
          memberId: updated.member_id,
          reason: data.reason,
        },
        actorId: ctx.userId,
      }).catch((err) =>
        logger.warn('[loans] event emit failed', { loanId: updated.id, error: (err as Error).message }),
      );

      await recordActivityInTx(client, {
        type: ActivityEventType.LOAN_REJECTED,
        dedupKey: `loan:${updated.id}:rejected`,
        group: { id: ctx.groupId, name: '' },
        actor: { userId: ctx.userId },
        transaction: {
          id: updated.id,
          type: 'Loan',
          amount: parseFloat(updated.principal_amount),
          currency: 'KES',
          status: 'rejected',
        },
      });

      return loanDates(updated);
    });
  },

  async disburse(_ctx: TenantContext, _id: string, _data: DisburseLoanInput): Promise<Loan> {
    throw new ValidationError(
      'Manual loan disbursement is disabled. Initiate the M-Pesa B2C transfer and wait for the provider callback.',
    );
  },

  async recordRepayment(_ctx: TenantContext, _loanId: string, _data: RecordRepaymentInput): Promise<LoanRepayment> {
    throw new ValidationError(
      'Manual loan repayment recording is disabled. Only provider-confirmed M-Pesa callbacks can settle repayments.',
    );
  },

  async markDefaulted(ctx: TenantContext, id: string, data: MarkDefaultedInput): Promise<Loan> {
    return withTransaction(ctx, async (client) => {
      const { rows: existing } = await client.query<Loan>(
        `SELECT * FROM loans WHERE id = $1 AND group_id = $2 FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!existing[0]) throw new NotFoundError('Loan', id);
      if (existing[0].status !== 'active') {
        throw new ValidationError(
          `Only active loans can be marked defaulted (current status: '${existing[0].status}')`,
        );
      }

      const prev = existing[0];
      const { rows } = await client.query<Loan>(
        `UPDATE loans
         SET    status = 'defaulted', defaulted_by = $1, defaulted_at = NOW(), default_reason = $2
         WHERE  id = $3 RETURNING *`,
        [ctx.userId, data.reason, id],
      );

      const updated = rows[0];
      await writeAuditLog(
        client,
        ctx,
        'loan.defaulted',
        id,
        { status: prev.status },
        { status: updated.status, reason: data.reason },
      );
      return loanDates(updated);
    });
  },

  /**
   * Second step — maker-checker: the officer who marked the loan defaulted
   * cannot be the one who writes it off (DB CHECK backstop in migration 084).
   * Posts DR 5004 Loan Write-offs / CR 1101 Loans Receivable for the
   * outstanding balance and zeroes it out — this debt is no longer expected
   * to be collected.
   */
  async writeOff(ctx: TenantContext, id: string, data: WriteOffLoanInput): Promise<Loan> {
    return withTransaction(ctx, async (client) => {
      const { rows: existing } = await client.query<Loan>(
        `SELECT * FROM loans WHERE id = $1 AND group_id = $2 FOR UPDATE`,
        [id, ctx.groupId],
      );
      if (!existing[0]) throw new NotFoundError('Loan', id);
      if (existing[0].status !== 'defaulted') {
        throw new ValidationError(`Only defaulted loans can be written off (current status: '${existing[0].status}')`);
      }
      if (existing[0].defaulted_by === ctx.userId) {
        throw new ForbiddenError(
          'Maker-checker: the officer who marked this loan defaulted cannot authorize its write-off',
        );
      }

      const prev = existing[0];
      const outstanding = parseFloat(prev.outstanding_balance ?? '0');
      let journalEntryId: string | null = null;
      if (outstanding > 0) {
        journalEntryId = await postTemplatedJournal(
          client,
          ctx.groupId,
          ctx.userId,
          'loan_writeoff',
          `Loan write-off — ${id}`,
          { outstanding },
          { reference: id },
        );
      }

      const { rows } = await client.query<Loan>(
        `UPDATE loans
         SET    status = 'written_off', written_off_by = $1, written_off_at = NOW(), write_off_reason = $2,
                outstanding_balance = 0, write_off_journal_entry_id = $3
         WHERE  id = $4 RETURNING *`,
        [ctx.userId, data.reason, journalEntryId, id],
      );

      const updated = rows[0];
      await writeAuditLog(
        client,
        ctx,
        'loan.written_off',
        id,
        { status: prev.status, outstanding_balance: prev.outstanding_balance },
        { status: updated.status, outstanding_balance: updated.outstanding_balance, reason: data.reason },
      );
      return loanDates(updated);
    });
  },
};

async function writeAuditLog(
  client: import('pg').PoolClient,
  ctx: TenantContext,
  action: string,
  resourceId: string,
  oldValues?: Record<string, unknown>,
  newValues?: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
     VALUES ($1, $2, $3, 'loan', $4, $5, $6)`,
    [
      ctx.groupId,
      ctx.userId,
      action,
      resourceId,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
    ],
  );
}
