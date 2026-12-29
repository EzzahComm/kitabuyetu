import { collectionMode } from './welfare-pilot';
import type { PoolClient } from 'pg';
import { withDb, type TenantContext } from '@/lib/db';
import { ValidationError } from '@/lib/utils/errors';
import { assertActiveMembership } from './membership-guard';
import type { StkRequestRow, FulfilmentInput } from './mpesa-allocation.service';
import { IS_SANDBOX, markSpineAllocated } from './mpesa-spine.service';
import { postTemplatedJournal, resolvePostingTemplate, buildTemplateLines } from './posting-templates.service';

export async function settleCollection(db: PoolClient, stk: StkRequestRow, input: FulfilmentInput) {
  if (!stk.initiated_by || Number(stk.amount) !== input.amount || input.amount <= 0) return false;
  const {
    rows: [entry],
  } = await db.query(
    `INSERT INTO welfare_pool_contributions
 (group_id,member_id,group_membership_id,amount,contribution_type,payment_method,mpesa_receipt_number,period_month,period_year,payment_id,scheme_id)
 SELECT gm.group_id,gm.member_id,gm.id,p.amount,'regular','mpesa',p.mpesa_receipt_number,
 extract(month from now() at time zone 'Africa/Nairobi'),extract(year from now() at time zone 'Africa/Nairobi'),p.id,$5
 FROM group_members gm JOIN payments p ON p.group_id=gm.group_id
 JOIN mpesa_stk_requests t ON t.checkout_request_id=p.mpesa_checkout_request_id AND t.group_id=p.group_id
 WHERE gm.group_id=$1 AND gm.member_id=$2 AND gm.status='active' AND p.status='completed'
 AND p.mpesa_receipt_number=$3 AND p.amount=$4 AND t.id=$6 AND t.purpose='welfare' AND t.initiated_by=gm.member_id AND t.welfare_scheme_id IS NOT DISTINCT FROM $5::uuid
 ON CONFLICT(payment_id) WHERE payment_id IS NOT NULL DO NOTHING RETURNING id,group_membership_id`,
    [stk.group_id, stk.initiated_by, input.receipt, input.amount, stk.welfare_scheme_id ?? null, stk.id],
  );
  if (!entry) return false;
  const journal = await postTemplatedJournal(
    db,
    stk.group_id,
    null,
    'welfare_pool_contribution',
    'Welfare contribution',
    { amount: input.amount },
    {
      reference: input.receipt,
      memberId: stk.initiated_by,
      groupMembershipId: entry.group_membership_id,
      isTest: IS_SANDBOX,
    },
  );
  if (!journal) throw new ValidationError('Missing welfare accounts');
  await markSpineAllocated(db, input.receipt, {
    detail: { product: 'welfare', welfareContributionId: entry.id, journal },
  });
  return true;
}

export async function memberStatement(ctx: TenantContext, schemeId?: string) {
  return withDb(ctx, async (db) => {
    const { membershipId, memberCode } = await assertActiveMembership(db, ctx.groupId, ctx.userId);
    const { rows } = await db.query(
      `SELECT c.created_at,c.amount,c.mpesa_receipt_number,coalesce(s.name,'General welfare') scheme
 FROM welfare_pool_contributions c LEFT JOIN welfare_schemes s ON c.scheme_id=s.id AND c.group_id=s.group_id
 WHERE c.group_id=$1 AND c.member_id=$2 AND c.group_membership_id=$3 AND ($4::text IS NULL OR coalesce(c.scheme_id::text,'general')=$4)
 ORDER BY c.created_at DESC,c.id`,
      [ctx.groupId, ctx.userId, membershipId, schemeId ?? null],
    );
    return { memberCode, rows };
  });
}
export async function collect(ctx: TenantContext, amount: number, schemeId?: string) {
  if (collectionMode(ctx.groupId) === 'off')
    throw new ValidationError('M-Pesa welfare collections are paused for this group.');
  const member = await withDb(ctx, async (db) => {
    const {
      rows: [m],
    } = await db.query(
      `SELECT m.phone,gm.membership_no FROM members m JOIN group_members gm ON gm.member_id=m.id
 WHERE gm.group_id=$1 AND gm.member_id=$2 AND gm.status='active' AND m.is_active
 AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM welfare_schemes s WHERE s.id=$3 AND s.group_id=$1
 AND (s.appeal_deadline IS NULL OR s.appeal_deadline>=(now() at time zone 'Africa/Nairobi')::date)))`,
      [ctx.groupId, ctx.userId, schemeId ?? null],
    );
    if (!m) return m;
    const template = await resolvePostingTemplate(db, 'welfare_pool_contribution', { groupId: ctx.groupId });
    const lines = buildTemplateLines(template, { amount });
    const codes = [...new Set(lines.map((line) => line.accountCode))];
    const accounts = await db.query(
      'SELECT account_code FROM accounts WHERE group_id=$1 AND is_active AND account_code=ANY($2::text[])',
      [ctx.groupId, codes],
    );
    if (codes.length < 2 || accounts.rows.length !== codes.length)
      throw new ValidationError('Ask your treasurer to check the welfare ledger accounts before paying.');
    return m;
  });
  if (!member?.phone || !member.membership_no)
    throw new ValidationError('Check your membership, registered phone and scheme deadline.');
  const { initiateSTKPush } = await import('./mpesa-stk.service');
  return initiateSTKPush({
    groupId: ctx.groupId,
    initiatedBy: ctx.userId,
    phone: member.phone,
    accountReference: member.membership_no,
    description: 'Welfare contribution',
    purpose: 'welfare',
    amount,
    welfareSchemeId: schemeId,
  });
}

export async function payout(ctx: TenantContext, id: string, action: 'submit' | 'approve' | 'reject', reason?: string) {
  const { memberPayoutsService } = await import('./member-payouts.service');
  const row = await withDb(
    ctx,
    async (db) =>
      (
        await db.query(
          `SELECT r.member_id,r.amount_approved,d.id payout_id,d.status FROM welfare_requests r
 LEFT JOIN disbursement_requests d ON d.group_id=r.group_id AND d.welfare_request_id=r.id AND d.status NOT IN ('rejected','cancelled')
 WHERE r.group_id=$1 AND r.id=$2 AND r.status='approved' AND r.member_id<>$3`,
          [ctx.groupId, id, ctx.userId],
        )
      ).rows[0],
  );
  if (!row || !Number.isSafeInteger(Number(row.amount_approved)))
    throw new ValidationError('An approved whole-shilling award to another member is required.');
  if (action === 'submit') {
    if (row.payout_id) throw new ValidationError('A payout already exists.');
    return memberPayoutsService.initiate(ctx, {
      memberId: row.member_id,
      amount: Number(row.amount_approved),
      purpose: 'other',
      description: 'Welfare award',
      paymentMethod: 'mpesa',
      welfareRequestId: id,
      idempotencyKey: 'welfare:' + crypto.randomUUID(),
    });
  }
  if (!row.payout_id || row.status !== 'pending_approval')
    throw new ValidationError('No payout awaits treasury approval.');
  return action === 'approve'
    ? memberPayoutsService.treasurerApprove(ctx, row.payout_id)
    : memberPayoutsService.treasurerReject(ctx, row.payout_id, reason!);
}
