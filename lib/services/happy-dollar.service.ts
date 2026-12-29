import type { PoolClient } from 'pg';
import { withDb, type TenantContext } from '@/lib/db';
import { ConflictError, ValidationError } from '@/lib/utils/errors';
import { checkPilot } from './club-service';
import { postSystemJournal } from './accounting.service';
import { IS_SANDBOX } from './mpesa-spine.service';
import { normalizePhone } from '@/lib/utils/phone';
import { z } from 'zod/v3';
import type { Gift } from '@/lib/utils/dues';

const id = z.string().uuid();
export const giftRequest = z
  .object({
    action: z.literal('give'),
    requestId: id,
    method: z.enum(['cash', 'mpesa', 'pledge']),
    amount: z.number().int().positive().max(999999999),
    note: z.string().trim().max(160),
    category: z.string().trim().min(1).max(80),
    membershipId: id.optional(),
    guestId: id.optional(),
    guestName: z.string().trim().min(1).max(100).optional(),
    phone: z
      .string()
      .regex(/^\+?(254|0)?[17]\d{8}$/)
      .optional(),
    pledgeId: id.optional(),
  })
  .strict()
  .refine(
    (x) =>
      [x.membershipId, x.guestId, x.guestName].filter(Boolean).length === 1 &&
      !(x.pledgeId && x.method === 'pledge') &&
      Boolean(x.phone) === (x.method === 'mpesa' && !x.membershipId),
    'Check contributor and M-Pesa number',
  );

const register = `SELECT g.id,g.category,g.note,g.membership_id,g.guest_id,g.guest_name,g.method,g.amount::text,g.pledge_id,
 (coalesce(p.payment_date,g.created_at) AT TIME ZONE 'Africa/Nairobi')::date::text AS date,
 coalesce(p.mpesa_receipt_number,j.reference) AS receipt,
 CASE WHEN g.withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN g.method='pledge' THEN 'pledged'
 WHEN j.status='posted' AND NOT j.is_test AND (g.method='cash' OR
 (p.status='completed' AND p.allocation_status='allocated' AND p.amount=g.amount)) THEN 'received'
 WHEN p.status='failed' THEN 'failed' WHEN p.status='pending' THEN 'pending' ELSE 'review' END AS state
 FROM rotary_gifts g LEFT JOIN payments p ON p.group_id=g.group_id AND p.id=g.payment_id
 LEFT JOIN journal_entries j ON j.group_id=g.group_id AND j.id=g.journal_id WHERE g.group_id=$1`;
export async function gifts(db: PoolClient, g: string) {
  return (await db.query<Gift>(register + ' ORDER BY date DESC,g.created_at DESC', [g])).rows;
}
async function income(
  db: PoolClient,
  group: string,
  user: string | null,
  gift: { id: string; category: string; membership_id?: string; member_id?: string; amount: number },
  reference: string,
) {
  const journal = await postSystemJournal(
    db,
    group,
    user,
    gift.category + ' · voluntary giving',
    [
      { accountCode: '1001', debit: gift.amount },
      { accountCode: '4004', credit: gift.amount },
    ],
    { reference, memberId: gift.member_id, groupMembershipId: gift.membership_id },
  );
  if (!journal) throw new ConflictError('Missing club income accounts.');
  await db.query('UPDATE rotary_gifts SET journal_id=$3 WHERE group_id=$1 AND id=$2', [group, gift.id, journal]);
}
async function audit(db: PoolClient, g: string, u: string | null, key: string, event: string) {
  await db.query(
    `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,$3,'rotary_gift',$4)`,
    [g, u, 'rotary_gift.' + event, key],
  );
}
export async function recordGift(
  ctx: TenantContext,
  x: z.infer<typeof giftRequest> | { action: 'withdraw'; id: string },
) {
  return withDb(ctx, async (db) => {
    const g = ctx.groupId;
    await checkPilot(db, g);
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('gifts:' || $1::text,0))", [g]);
    if (x.action === 'withdraw') {
      const result = await db.query(
        "UPDATE rotary_gifts SET withdrawn_at=now() WHERE group_id=$1 AND id=$2 AND method='pledge' AND withdrawn_at IS NULL",
        [g, x.id],
      );
      if (!result.rowCount) throw new ConflictError('Pledge unavailable.');
      await audit(db, g, ctx.userId, x.id, 'withdrawn');
      return;
    }
    let guest = x.guestName;
    if (x.guestId)
      guest = (
        await db.query('SELECT guest_name FROM rotary_gifts WHERE group_id=$1 AND guest_id=$2 LIMIT 1', [g, x.guestId])
      ).rows[0]?.guest_name;
    const member = x.membershipId
      ? (
          await db.query(
            `SELECT m.id,m.phone FROM group_members gm JOIN members m ON m.id=gm.member_id
WHERE gm.group_id=$1 AND gm.id=$2 AND gm.is_active AND gm.status='active' AND m.is_active`,
            [g, x.membershipId],
          )
        ).rows[0]
      : null;
    if (!member && !guest) throw new ValidationError('Unknown contributor.');
    if (x.pledgeId) {
      const entries = (await db.query<Gift>(register + ' AND (g.id=$2 OR g.pledge_id=$2)', [g, x.pledgeId])).rows;
      const pledge = entries.find((a) => a.id === x.pledgeId && a.state === 'pledged');
      const used = entries.filter((a) => a.pledge_id && a.state !== 'failed').reduce((s, a) => s + Number(a.amount), 0);
      if (
        !pledge ||
        pledge.category !== x.category ||
        pledge.membership_id !== (x.membershipId ?? null) ||
        pledge.guest_id !== (x.guestId ?? null) ||
        used + x.amount > Number(pledge.amount)
      )
        throw new ConflictError('Check pledge, contributor and payments in progress.');
    }
    if (
      x.method !== 'pledge' &&
      (
        await db.query(
          `SELECT id FROM accounts WHERE group_id=$1 AND is_active AND
 ((account_code='1001' AND type='asset') OR (account_code='4004' AND type='income'))`,
          [g],
        )
      ).rowCount !== 2
    )
      throw new ConflictError('Check club income accounts.');
    const added = await db.query(
      `INSERT INTO rotary_gifts(id,group_id,membership_id,guest_id,guest_name,amount,category,note,method,pledge_id)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
      [
        x.requestId,
        g,
        x.membershipId,
        x.guestId ?? (guest ? x.requestId : null),
        guest,
        x.amount,
        x.category,
        x.note,
        x.method,
        x.pledgeId,
      ],
    );
    if (!added.rowCount) throw new ConflictError('Already recorded.');
    await audit(db, g, ctx.userId, x.requestId, x.method);
    if (x.method === 'cash')
      await income(
        db,
        g,
        ctx.userId,
        {
          id: x.requestId,
          category: x.category,
          amount: x.amount,
          member_id: member?.id,
          membership_id: x.membershipId,
        },
        'GIFT-' + x.requestId.slice(0, 12),
      );
    if (x.method === 'mpesa') {
      if (IS_SANDBOX) throw new ValidationError('Live M-Pesa required.');
      return { phone: normalizePhone(member?.phone ?? x.phone), amount: x.amount, happyGiftId: x.requestId };
    }
  });
}
export async function postHappyDollar(db: PoolClient, groupId: string, checkout: string, amount: number) {
  const { rows } = await db.query(
    `SELECT g.id,g.category,gm.member_id,g.membership_id,g.journal_id,p.id payment,p.mpesa_receipt_number receipt
 FROM rotary_gifts g JOIN payments p ON p.group_id=g.group_id AND p.id=g.payment_id
 LEFT JOIN group_members gm ON gm.group_id=g.group_id AND gm.id=g.membership_id
 WHERE g.group_id=$1 AND p.mpesa_checkout_request_id=$2 AND g.amount=$3 AND p.amount=g.amount AND g.method='mpesa'
 AND p.status='completed' AND p.channel='stk' AND p.currency='KES' AND p.invoice_id IS NULL FOR UPDATE OF g,p`,
    [groupId, checkout, amount],
  );
  const gift = rows[0];
  if (!gift) throw new ConflictError('Payment does not match voluntary gift.');
  if (gift.journal_id) return;
  if (IS_SANDBOX) throw new ConflictError('Live M-Pesa required.');
  await income(db, groupId, null, { ...gift, amount }, gift.receipt ?? checkout);
  await db.query(
    "UPDATE payments SET allocation_status='allocated',payment_date=coalesce(payment_date,now()) WHERE group_id=$1 AND id=$2",
    [groupId, gift.payment],
  );
  await audit(db, groupId, null, gift.id, 'received');
}
