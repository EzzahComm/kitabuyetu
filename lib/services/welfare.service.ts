import { schemeFilter, type SchemeAction, type Scheme } from '@/lib/welfare/schemes';
import { withDb, withTransaction, type TenantContext } from '@/lib/db';
import { NotFoundError, ValidationError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';
import { z } from 'zod/v3';

// ─── Schemas ──────────────────────────────────────────────────────────────────

export const CreateWelfareRequestSchema = z.object({
  beneficiaryId: z.string().uuid().optional(),
  schemeId: z.string().uuid().optional(),
  requestType: z.enum([
    'funeral',
    'hospital',
    'emergency',
    'education',
    'maternity',
    'bereavement',
    'disability',
    'other',
  ]),
  title: z.string().min(5).max(255),
  description: z.string().optional(),
  amountRequested: z.coerce.number().positive(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  notes: z.string().optional(),
});

export const ReviewWelfareRequestSchema = z.object({
  confirmProposal: z.boolean().optional(),
  action: z.enum(['approve', 'reject']),
  amountApproved: z.coerce.number().positive().finite().multipleOf(0.01).optional(),
  rejectionReason: z.string().optional(),
  notes: z.string().optional(),
});

export const DisburseWelfareSchema = z
  .object({
    amountDisbursed: z.coerce.number().positive(),
    notes: z.string().optional(),
  })
  .strict()
  .refine(() => false, { message: 'Manual welfare disbursement is disabled; wait for the M-Pesa provider callback.' });

export const WelfareQuerySchema = z.object({
  requestId: z.string().uuid().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  schemeId: schemeFilter.optional(),
  status: z.string().optional(),
  memberId: z.string().uuid().optional(),
});

export const RecordWelfarePoolSchema = z
  .object({
    memberId: z.string().uuid(),
    amount: z.coerce.number().positive(),
    contributionType: z.enum(['regular', 'emergency_levy', 'special', 'bereavement_levy']).default('regular'),
    periodMonth: z.coerce.number().int().min(1).max(12).optional(),
    periodYear: z.coerce.number().int().min(2020).optional(),
    notes: z.string().optional(),
  })
  .strict()
  .refine(() => false, {
    message: 'Manual welfare pool entries are disabled; use provider-confirmed payment allocation.',
  });

export type CreateWelfareRequestInput = z.infer<typeof CreateWelfareRequestSchema>;
export type ReviewWelfareRequestInput = z.infer<typeof ReviewWelfareRequestSchema>;
export type DisburseWelfareInput = z.infer<typeof DisburseWelfareSchema>;
export type WelfareQueryInput = z.infer<typeof WelfareQuerySchema>;
export type RecordWelfarePoolInput = z.infer<typeof RecordWelfarePoolSchema>;

// ─── Service ──────────────────────────────────────────────────────────────────

// Keep the display and the approval check on one consistent Postgres snapshot.
// A partially paid award commits only its outstanding portion.
const lockFund = 'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))';
export const fundSql = `
  WITH receipts AS (
    SELECT COALESCE(SUM(amount),0) AS collected, COUNT(*) AS contributions
    FROM welfare_pool_contributions WHERE group_id=$1 AND ($2::text IS NULL OR COALESCE(scheme_id::text,'general')=$2)
  ), awards AS (
    SELECT COALESCE(SUM(amount_disbursed),0) AS paid,
      COALESCE(SUM(GREATEST(COALESCE(amount_approved,amount_requested) -
        COALESCE(amount_disbursed,0),0)) FILTER (WHERE status='approved'),0) AS reserved,
      COUNT(*) FILTER (WHERE status IN ('pending','under_review')) AS pending_count,
      COUNT(*) FILTER (WHERE status='approved') AS approved_count,
      COUNT(*) FILTER (WHERE status='disbursed') AS disbursed_count
    FROM welfare_requests WHERE group_id=$1 AND ($2::text IS NULL OR COALESCE(scheme_id::text,'general')=$2)
  )
  SELECT *, collected-paid AS balance, collected-paid-reserved AS available
  FROM receipts CROSS JOIN awards`;

export const welfareService = {
  async schemes(ctx: TenantContext) {
    return withDb(
      ctx,
      async (db) =>
        (
          await db.query<Scheme>(
            `SELECT s.id,s.name,s.constitution,s.policy_version,s.reminder_channel,s.waiting_days,s.appeal_target,s.appeal_deadline::text,
       s.appeal_deadline<(now() at time zone 'Africa/Nairobi')::date AS closed,
       (gm.joined_at+s.waiting_days)::text eligible_from,
       gm.joined_at+s.waiting_days>(now() at time zone 'Africa/Nairobi')::date waiting,s.monthly_due,s.approvals_required,s.minimum_paid,s.benefit_limit,COALESCE(SUM(c.amount),0) member_paid
       FROM welfare_schemes s JOIN group_members gm ON gm.group_id=s.group_id AND gm.member_id=$2 LEFT JOIN welfare_pool_contributions c
       ON c.group_id=s.group_id AND c.scheme_id=s.id AND c.member_id=$2
       WHERE s.group_id=$1 GROUP BY s.id,gm.joined_at ORDER BY s.name`,
            [ctx.groupId, ctx.userId],
          )
        ).rows,
    );
  },

  async manageScheme(ctx: TenantContext, data: SchemeAction) {
    return withTransaction(ctx, async (db) => {
      let id: string;
      if (data.action === 'create') {
        if (data.appeal && data.monthlyDue > 0)
          throw new ValidationError('Emergency appeals cannot charge monthly dues.');
        const { rows } = await db.query(
          `INSERT INTO welfare_schemes(group_id,name,minimum_paid,benefit_limit,monthly_due,approvals_required,constitution,waiting_days,appeal_target,appeal_deadline)
          SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10 WHERE $10::date IS NULL OR $10::date>=(now() at time zone 'Africa/Nairobi')::date ON CONFLICT DO NOTHING RETURNING id`,
          [
            ctx.groupId,
            data.name,
            data.minimumPaid,
            data.benefitLimit,
            data.monthlyDue,
            data.approvalsRequired,
            data.constitution,
            data.waitingDays,
            data.appeal?.target ?? null,
            data.appeal?.deadline ?? null,
          ],
        );
        if (!rows.length) throw new ValidationError('Choose a unique scheme name and a current or future deadline.');
        id = rows[0].id;
      } else if (data.action === 'reminders') {
        if (data.channel === 'whatsapp' && !data.template)
          throw new ValidationError('Choose an approved WhatsApp template.');
        const result = await db.query(
          `UPDATE welfare_schemes SET reminder_channel=$3,reminder_actor=$4,reminder_template=$5
        WHERE group_id=$1 AND id=$2 AND monthly_due>0 RETURNING id`,
          [ctx.groupId, data.schemeId, data.channel, ctx.userId, data.channel === 'whatsapp' ? data.template : null],
        );
        if (!result.rows.length) throw new ValidationError('Select a scheme with monthly dues.');
        id = data.schemeId;
      } else {
        await db.query(lockFund, ['welfare:' + ctx.groupId]);
        // A whole receipt can leave General once, without consuming committed money.
        const { rows } = await db.query(
          `UPDATE welfare_pool_contributions c SET scheme_id=$3
          WHERE c.group_id=$1 AND c.id=$4 AND c.scheme_id IS NULL AND c.payment_id IS NOT NULL
          AND EXISTS(SELECT 1 FROM welfare_schemes WHERE group_id=$1 AND id=$3 AND (appeal_deadline IS NULL OR appeal_deadline>=(now() at time zone 'Africa/Nairobi')::date))
          AND c.amount <= (SELECT available FROM (${fundSql}) f) RETURNING c.id`,
          [ctx.groupId, 'general', data.schemeId, data.receiptId],
        );
        if (!rows.length)
          throw new ValidationError('Check the scheme, confirmed receipt and available general balance.');
        id = data.schemeId;
      }
      await db.query(
        `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
        VALUES($1,$2,$3,'welfare_scheme',$4,$5)`,
        [ctx.groupId, ctx.userId, 'welfareScheme.' + data.action, id, JSON.stringify(data)],
      );
      return { id };
    });
  },

  async listRequests(ctx: TenantContext, params: WelfareQueryInput, manage = false) {
    return withDb(ctx, async (client) => {
      const offset = (params.page - 1) * params.limit;
      const conditions: string[] = ['wr.group_id = $1'];
      const args: unknown[] = [ctx.groupId];
      let i = 2;

      if (params.requestId) {
        conditions.push('wr.id = $' + i++);
        args.push(params.requestId);
      }
      if (params.schemeId) {
        conditions.push("COALESCE(wr.scheme_id::text,'general')=$" + i++);
        args.push(params.schemeId);
      }
      if (params.status) {
        conditions.push(`wr.status = $${i++}`);
        args.push(params.status);
      }
      const memberId = !manage ? ctx.userId : params.memberId;
      if (memberId) {
        conditions.push(`wr.member_id = $${i++}`);
        args.push(memberId);
      }

      const voterIndex = i++;
      const where = conditions.join(' AND ');

      const { rows: items } = await client.query(
        `SELECT wr.*,(SELECT d.status::text FROM disbursement_requests d WHERE d.welfare_request_id=wr.id AND d.group_id=wr.group_id AND d.status NOT IN ('cancelled','rejected')) AS payout_status,COALESCE((SELECT approvals_required FROM welfare_schemes WHERE group_id=wr.group_id AND id=wr.scheme_id),1) AS approvals_required,
        ${manage ? "(SELECT full_name||' ('||relationship||')' FROM welfare_beneficiaries b WHERE b.id=wr.beneficiary_id AND b.group_id=wr.group_id AND b.member_id=wr.member_id)" : 'NULL'} AS beneficiary_name,
        EXISTS(SELECT 1 FROM welfare_decisions d WHERE d.group_id=wr.group_id AND d.request_id=wr.id AND d.officer_id=$${voterIndex}) AS voted,

                m.first_name || ' ' || m.last_name AS member_name,
                m.phone AS member_phone,
                ab.first_name || ' ' || ab.last_name AS approved_by_name,
                db.first_name || ' ' || db.last_name AS disbursed_by_name
         FROM   welfare_requests wr
         JOIN   members m  ON m.id = wr.member_id
         LEFT JOIN members ab ON ab.id = wr.approved_by
         LEFT JOIN members db ON db.id = wr.disbursed_by
         WHERE  ${where}
         ORDER  BY wr.created_at DESC
         LIMIT  $${i++} OFFSET $${i++}`,
        [...args, ctx.userId, params.limit, offset],
      );
      const {
        rows: [{ count }],
      } = await client.query(`SELECT COUNT(*) FROM welfare_requests wr WHERE ${where}`, args);
      return {
        items,
        total: Number(count),
        totalPages: Math.ceil(Number(count) / params.limit),
        page: params.page,
        pageSize: params.limit,
      };
    });
  },

  async getById(ctx: TenantContext, id: string, manage = false) {
    return withDb(ctx, async (client) => {
      const { rows } = await client.query(
        `SELECT wr.*,
                m.first_name || ' ' || m.last_name AS member_name,
                m.phone AS member_phone,
                rv.first_name || ' ' || rv.last_name AS reviewed_by_name,
                ab.first_name || ' ' || ab.last_name AS approved_by_name,
                rb.first_name || ' ' || rb.last_name AS rejected_by_name,
                db.first_name || ' ' || db.last_name AS disbursed_by_name
         FROM   welfare_requests wr
         JOIN   members m   ON m.id = wr.member_id
         LEFT JOIN members rv ON rv.id = wr.reviewed_by
         LEFT JOIN members ab ON ab.id = wr.approved_by
         LEFT JOIN members rb ON rb.id = wr.rejected_by
         LEFT JOIN members db ON db.id = wr.disbursed_by
         WHERE  wr.id = $1 AND wr.group_id = $2${!manage ? ' AND wr.member_id = $3' : ''}`,
        !manage ? [id, ctx.groupId, ctx.userId] : [id, ctx.groupId],
      );
      if (!rows[0]) throw new NotFoundError('Welfare request', id);
      return rows[0];
    });
  },

  async createRequest(ctx: TenantContext, data: CreateWelfareRequestInput) {
    return withTransaction(ctx, async (client) => {
      // Requester must hold an active membership in THIS group (audit H-1);
      // its id is stamped on the row (§6a).
      const { membershipId } = await assertActiveMembership(client, ctx.groupId, ctx.userId);

      if (data.beneficiaryId) {
        const { rows } = await client.query(
          `SELECT id FROM welfare_beneficiaries WHERE group_id=$1 AND member_id=$2 AND membership_id=$3 AND id=$4 AND archived_at IS NULL FOR SHARE`,
          [ctx.groupId, ctx.userId, membershipId, data.beneficiaryId],
        );
        if (!rows.length) throw new ValidationError('Select an active beneficiary from your membership.');
      }
      if (data.schemeId) {
        const {
          rows: [rule],
        } = await client.query(
          `SELECT $4::numeric <= s.benefit_limit AS within_limit,
          (SELECT joined_at FROM group_members WHERE group_id=$1 AND member_id=$3)+s.waiting_days <= (now() at time zone 'Africa/Nairobi')::date AS mature,
          s.minimum_paid <= COALESCE((SELECT SUM(amount) FROM welfare_pool_contributions
            WHERE group_id=$1 AND scheme_id=$2 AND member_id=$3),0) AS eligible
          FROM welfare_schemes s WHERE s.group_id=$1 AND s.id=$2`,
          [ctx.groupId, data.schemeId, ctx.userId, data.amountRequested],
        );
        if (!rule) throw new NotFoundError('Welfare scheme', data.schemeId);
        if (!rule.mature) throw new ValidationError('Membership waiting period has not ended.');
        if (!rule.eligible) throw new ValidationError('Minimum contributions for this scheme have not been met.');
        if (!rule.within_limit) throw new ValidationError('Amount exceeds the scheme benefit limit.');
      }
      const { rows } = await client.query(
        `INSERT INTO welfare_requests
           (group_id, member_id, group_membership_id, request_type, title, description,
            amount_requested, priority, notes, status,scheme_id,beneficiary_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11)
         RETURNING *`,
        [
          ctx.groupId,
          ctx.userId,
          membershipId,
          data.requestType,
          data.title,
          data.description ?? null,
          data.amountRequested,
          data.priority,
          data.notes ?? null,
          data.schemeId ?? null,
          data.beneficiaryId ?? null,
        ],
      );

      // Record audit log for welfare request creation — user-triggered
      await client.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ctx.groupId,
          ctx.userId,
          'welfareRequest.create',
          'welfare_request',
          rows[0].id,
          null,
          JSON.stringify({
            request_type: data.requestType,
            amount_requested: data.amountRequested,
            priority: data.priority,
            status: 'pending',
          }),
        ],
      );

      return rows[0];
    });
  },

  async reviewRequest(ctx: TenantContext, id: string, data: ReviewWelfareRequestInput) {
    return withTransaction(ctx, async (client) => {
      const {
        rows: [req],
      } = await client.query(
        `SELECT r.*,COALESCE(s.approvals_required,1) approvals_required FROM welfare_requests r
 LEFT JOIN welfare_schemes s ON s.group_id=r.group_id AND s.id=r.scheme_id
 WHERE r.id=$1 AND r.group_id=$2 FOR UPDATE OF r`,
        [id, ctx.groupId],
      );
      if (!req) throw new NotFoundError('Welfare request', id);
      if (req.status !== 'pending' && req.status !== 'under_review') {
        throw new ValidationError(`Cannot review a request with status '${req.status}'`);
      }

      if (req.member_id === ctx.userId) throw new ValidationError('Another officer must review your request.');
      if (data.action === 'reject' && (data.rejectionReason?.trim().length ?? 0) < 5)
        throw new ValidationError('Provide a rejection reason of at least five characters.');
      const committee = req.approvals_required === 2;
      if (committee) {
        await assertActiveMembership(client, ctx.groupId, ctx.userId);
        if (Boolean(req.proposed_amount) !== Boolean(data.confirmProposal))
          throw new ValidationError('The review stage changed. Refresh before deciding.');
        const { rows } = await client.query(
          `INSERT INTO welfare_decisions(group_id,request_id,officer_id,decision,amount,reason)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING officer_id`,
          [
            ctx.groupId,
            id,
            ctx.userId,
            data.action,
            data.action === 'approve' ? (data.amountApproved ?? req.proposed_amount ?? req.amount_requested) : null,
            data.rejectionReason ?? null,
          ],
        );
        if (!rows.length) throw new ValidationError('A different officer must make the final decision.');
      }
      if (data.action === 'approve') {
        const amount = req.proposed_amount ?? data.amountApproved ?? req.amount_requested;
        if (
          req.proposed_amount &&
          data.amountApproved !== undefined &&
          Number(req.proposed_amount) !== data.amountApproved
        )
          throw new ValidationError('The proposed amount cannot change at final approval.');
        // Serialize awards across different requests in this group. Read the
        // totals AFTER acquiring the transaction lock to see prior commits.
        await client.query(lockFund, ['welfare:' + ctx.groupId]);
        const {
          rows: [check],
        } = await client.query(
          `SELECT $3::numeric <= available AS funded, $3::numeric <= $4::numeric AS within_request
           FROM (${fundSql}) fund`,
          [ctx.groupId, req.scheme_id ?? 'general', amount, req.amount_requested],
        );
        if (!check.within_request) throw new ValidationError('The award exceeds the requested amount.');
        if (!check.funded) throw new ValidationError('Insufficient available welfare funds after existing approvals.');
        if (committee && !req.proposed_amount) {
          const { rows } = await client.query(
            `UPDATE welfare_requests SET status='under_review',proposed_amount=$1,reviewed_by=$2,reviewed_at=now() WHERE id=$3 AND group_id=$4 RETURNING *`,
            [amount, ctx.userId, id, ctx.groupId],
          );
          await client.query(
            `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values) VALUES($1,$2,'welfareRequest.recommend','welfare_request',$3,$4)`,
            [ctx.groupId, ctx.userId, id, JSON.stringify({ amount })],
          );
          return rows[0];
        }
        const { rows } = await client.query(
          `UPDATE welfare_requests SET
             status='approved', amount_approved=$1, approved_by=$2,
             approved_at=now(), notes=COALESCE($3, notes), updated_at=now()
           WHERE id=$4 AND group_id=$5 RETURNING *`,
          [amount, ctx.userId, data.notes ?? null, id, ctx.groupId],
        );

        // Record audit log for welfare request approval — user-triggered
        await client.query(
          `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            ctx.groupId,
            ctx.userId,
            'welfareRequest.approve',
            'welfare_request',
            id,
            JSON.stringify({ status: req.status }),
            JSON.stringify({ status: 'approved', amount_approved: amount }),
          ],
        );

        return rows[0];
      } else {
        const { rows } = await client.query(
          `UPDATE welfare_requests SET
             status='rejected', rejected_by=$1, rejected_at=now(),
             rejection_reason=$2, notes=COALESCE($3, notes), updated_at=now()
           WHERE id=$4 AND group_id=$5 RETURNING *`,
          [ctx.userId, data.rejectionReason, data.notes ?? null, id, ctx.groupId],
        );

        // Record audit log for welfare request rejection — user-triggered
        await client.query(
          `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            ctx.groupId,
            ctx.userId,
            'welfareRequest.reject',
            'welfare_request',
            id,
            JSON.stringify({ status: req.status }),
            JSON.stringify({ status: 'rejected', rejection_reason: data.rejectionReason }),
          ],
        );

        return rows[0];
      }
    });
  },

  async disburse(_ctx: TenantContext, _id: string, _data: DisburseWelfareInput) {
    throw new ValidationError(
      'Manual welfare disbursement is disabled. Complete the M-Pesa B2C transfer and wait for the provider callback.',
    );
  },

  async getPoolSummary(ctx: TenantContext, schemeId?: string) {
    return withDb(ctx, async (client) => {
      const {
        rows: [fund],
      } = await client.query(fundSql, [ctx.groupId, schemeId ?? null]);
      return {
        totalCollected: Number(fund.collected),
        totalContributions: Number(fund.contributions),
        totalDisbursed: Number(fund.paid),
        balance: Number(fund.balance),
        reserved: Number(fund.reserved),
        available: Number(fund.available),
        pendingCount: Number(fund.pending_count),
        approvedCount: Number(fund.approved_count),
        disbursedCount: Number(fund.disbursed_count),
      };
    });
  },

  async recordPoolContribution(_ctx: TenantContext, _data: RecordWelfarePoolInput) {
    throw new ValidationError(
      'Manual welfare contributions are disabled. Contributions are allocated only from provider-confirmed M-Pesa payments.',
    );
  },

  async listPoolContributions(
    ctx: TenantContext,
    params: { page: number; limit: number; schemeId?: string },
    manage = false,
  ) {
    return withDb(ctx, async (client) => {
      const offset = (params.page - 1) * params.limit;
      let where = !manage ? 'wpc.group_id = $1 AND wpc.member_id = $2' : 'wpc.group_id = $1';
      const args = !manage ? [ctx.groupId, ctx.userId] : [ctx.groupId];
      if (params.schemeId) {
        args.push(params.schemeId);
        where += " AND COALESCE(wpc.scheme_id::text,'general')=$" + args.length;
      }
      const { rows: items } = await client.query(
        `SELECT wpc.id,wpc.payment_id IS NOT NULL AS confirmed, wpc.amount, wpc.created_at, wpc.mpesa_receipt_number, m.first_name || ' ' || m.last_name AS member_name
         FROM welfare_pool_contributions wpc
         JOIN members m ON m.id = wpc.member_id
         WHERE ${where}
         ORDER BY wpc.created_at DESC, wpc.id DESC
         LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
        [...args, params.limit, offset],
      );
      const {
        rows: [{ count }],
      } = await client.query(`SELECT COUNT(*) FROM welfare_pool_contributions wpc WHERE ${where}`, args);
      return { items, total: Number(count), totalPages: Math.ceil(Number(count) / params.limit) };
    });
  },
};

// Client request-body types. z.input, not z.infer: a field carrying
// .default() is optional on the wire but present after parsing, so the
// server-side *Input aliases above are the wrong shape for a caller.
export type CreateWelfareRequestPayload = z.input<typeof CreateWelfareRequestSchema>;
export type ReviewWelfareRequestPayload = z.input<typeof ReviewWelfareRequestSchema>;
export type RecordWelfarePoolPayload = z.input<typeof RecordWelfarePoolSchema>;
