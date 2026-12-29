import type { PoolClient } from 'pg';
import { withDb, type TenantContext } from '@/lib/db';
import { ConflictError, ValidationError } from '@/lib/utils/errors';
import { checkPilot } from './club-service';
import { postSystemJournal } from './accounting.service';
import { IS_SANDBOX } from './mpesa-spine.service';
import { normalizePhone } from '@/lib/utils/phone';

// Reserve before the external call. If delivery is uncertain, keep the hold for review.
export async function reserveHappyDollar(ctx: TenantContext, id: string, expectedAmount: string) {
  if (IS_SANDBOX) throw new ValidationError('Happy Dollar collection requires live M-Pesa.');
  return withDb(ctx, async (db) => {
    const g = ctx.groupId;
    await checkPilot(db, g);
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('dues:' || $1::text,0))", [g]);
    const { rows } = await db.query(
      `SELECT i.amount,m.phone FROM dues_invoices i
 JOIN dues_plans d ON d.group_id=i.group_id AND d.id=i.plan_id
 JOIN group_members gm ON gm.group_id=i.group_id AND gm.id=i.membership_id
 JOIN members m ON m.id=gm.member_id
 LEFT JOIN payments p ON p.group_id=i.group_id AND p.id=i.happy_payment_id
 WHERE i.group_id=$1 AND i.id=$2 AND d.rotary_kind='happy_dollar'
 AND i.voided_at IS NULL AND i.amount=$3 AND i.happy_journal_id IS NULL
 AND (i.happy_requested_at IS NULL OR p.status='failed')
 AND gm.is_active AND gm.status='active' AND m.is_active AND m.phone IS NOT NULL
 AND NOT EXISTS(SELECT FROM dues_matches WHERE group_id=$1 AND invoice_id=i.id AND reversed_at IS NULL)
 AND (SELECT count(*) FROM accounts WHERE group_id=$1 AND is_active AND
 ((account_code='1001' AND type='asset') OR (account_code='4004' AND type='income')))=2
 FOR UPDATE OF i`,
      [g, id, expectedAmount],
    );
    if (!rows.length)
      throw new ConflictError('Check the invoice, pending requests, membership and club income accounts.');
    const amount = Number(rows[0].amount);
    if (!Number.isSafeInteger(amount) || amount < 1) throw new ValidationError('Use whole shillings for Happy Dollar.');
    const phone = normalizePhone(rows[0].phone);
    await db.query(
      'UPDATE dues_invoices SET happy_requested_at=now(),happy_payment_id=NULL WHERE group_id=$1 AND id=$2',
      [g, id],
    );
    return { phone, amount };
  });
}

export async function postHappyDollar(db: PoolClient, groupId: string, checkout: string, amount: number) {
  const { rows } = await db.query(
    `SELECT i.id,i.member_id,i.membership_id,i.happy_journal_id,p.id AS payment,p.mpesa_receipt_number AS receipt
 FROM dues_invoices i JOIN dues_plans d ON d.group_id=i.group_id AND d.id=i.plan_id
 JOIN payments p ON p.group_id=i.group_id AND p.id=i.happy_payment_id
 WHERE i.group_id=$1 AND p.mpesa_checkout_request_id=$2 AND i.amount=$3 AND p.amount=i.amount
 AND p.status='completed' AND p.channel='stk' AND p.currency='KES' AND p.invoice_id IS NULL
 AND d.rotary_kind='happy_dollar' AND i.voided_at IS NULL FOR UPDATE OF i,p`,
    [groupId, checkout, amount],
  );
  const bill = rows[0];
  if (!bill) throw new ConflictError('Happy Dollar payment does not match its invoice.');
  if (bill.happy_journal_id) return;
  const journal = await postSystemJournal(
    db,
    groupId,
    null,
    'Happy Dollar · club income',
    [
      { accountCode: '1001', debit: amount },
      { accountCode: '4004', credit: amount },
    ],
    {
      reference: bill.receipt ?? checkout,
      memberId: bill.member_id,
      groupMembershipId: bill.membership_id,
      isTest: IS_SANDBOX,
    },
  );
  if (!journal) throw new ConflictError('Missing club income accounts.');
  await db.query('UPDATE dues_invoices SET happy_journal_id=$3 WHERE group_id=$1 AND id=$2', [
    groupId,
    bill.id,
    journal,
  ]);
  await db.query(
    "UPDATE payments SET allocation_status='allocated',payment_date=coalesce(payment_date,now()) WHERE group_id=$1 AND id=$2",
    [groupId, bill.payment],
  );
  await db.query(
    `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
 VALUES($1,NULL,'happy_dollar.received','dues_invoice',$2,$3)`,
    [groupId, bill.id, JSON.stringify({ payment: bill.payment, journal, amount })],
  );
}
