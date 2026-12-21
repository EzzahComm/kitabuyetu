/**
 * FIN-20261216-01. Synthetic cases only. Nothing here authorizes a live
 * correction. Exercise the real balance, ownership and audit triggers in
 * an isolated transaction, then roll it back even on success.
 */
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db';
import { postSystemJournal } from '@/lib/services/accounting.service';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';

const report = readFileSync('scripts/ops/reconcile-stk-receipts.sql', 'utf8');
type Review = { case_digest: string; finding: string; amount: string; recovered: boolean; transaction_status: string };
function fingerprint(rows: Review[]) {
  return createHash('sha256')
    .update(
      rows
        .map((r) => r.case_digest)
        .sort()
        .join(','),
    )
    .digest('hex');
}

async function seed(db: PoolClient, groupId: string, member: string, amount: number, duplicate: boolean) {
  const checkout = randomUUID();
  const receipt = randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase();
  const merchant = randomUUID();
  const {
    rows: [gm],
  } = await db.query('SELECT id FROM group_members WHERE group_id=$1 AND member_id=$2', [groupId, member]);
  async function credit(ref: string, providerReceipt: string | null) {
    const journal = await postSystemJournal(
      db,
      groupId,
      null,
      'Fixture deposit',
      [
        { accountCode: '1001', debit: amount },
        { accountCode: '4001', credit: amount },
      ],
      { reference: ref, memberId: member, groupMembershipId: gm.id },
    );
    const {
      rows: [c],
    } = await db.query(
      `INSERT INTO contributions(group_id,member_id,group_membership_id,amount,contribution_date,status,payment_method,mpesa_receipt_number,journal_entry_id)
      VALUES($1,$2,$3,$4,CURRENT_DATE,'completed','mpesa',$5,$6) RETURNING id`,
      [groupId, member, gm.id, amount, providerReceipt, journal],
    );
    return c.id as string;
  }
  const recovery = await credit(checkout, null);
  const keep = duplicate ? await credit(receipt, receipt) : recovery;
  const {
    rows: [s],
  } = await db.query(
    `WITH txn AS (
    INSERT INTO mpesa_transactions(group_id,transaction_type,direction,amount,status,is_test)
    VALUES ($1,'stk_push','inbound',$2,'pending',false) RETURNING id)
    INSERT INTO mpesa_stk_requests(group_id,mpesa_transaction_id,amount,checkout_request_id,merchant_request_id,
      phone,account_reference,description,purpose,status,contribution_id,completed_at)
    SELECT $1,id,$2,$3,$4,'254700000000','CONTRIB','Test','contribution','completed',$5,now() FROM txn RETURNING id,mpesa_transaction_id`,
    [groupId, amount, checkout, merchant, recovery],
  );
  const {
    rows: [p],
  } = await db.query(
    `INSERT INTO payments(group_id,amount,payment_method,status,mpesa_checkout_request_id,channel)
    VALUES($1,$2,'mpesa','completed',$3,'stk') RETURNING id`,
    [groupId, amount, checkout],
  );
  await db.query(`INSERT INTO mpesa_callbacks(callback_type,body,processed) VALUES('stk_push',$1,true)`, [
    JSON.stringify({
      Body: {
        stkCallback: {
          MerchantRequestID: merchant,
          CheckoutRequestID: checkout,
          ResultCode: 0,
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: amount },
              { Name: 'MpesaReceiptNumber', Value: receipt },
            ],
          },
        },
      },
    }),
  ]);
  await db.query("INSERT INTO mpesa_reconciliations(group_id,status,details) VALUES($1,'completed',$2)", [
    groupId,
    JSON.stringify([{ id: s.id, action: 'resolved_completed', code: '0' }]),
  ]);
  return {
    groupId,
    member,
    amount,
    duplicate,
    recovery,
    keep,
    receipt,
    checkout,
    payment: p.id as string,
    stk: s.id as string,
    txn: s.mpesa_transaction_id as string,
  };
}
type Fixture = Awaited<ReturnType<typeof seed>>;

async function correctFixture(db: PoolClient, f: Fixture, maker: string, checker: string) {
  if (maker === checker) throw new Error('Separate reviewers required for this rehearsal');
  const {
    rows: [p],
  } = await db.query(
    `SELECT id FROM payments WHERE id=$1 AND group_id=$2 AND amount=$3
    AND status='completed' AND allocation_status='received' AND mpesa_receipt_number IS NULL
    AND mpesa_checkout_request_id=$4 FOR UPDATE`,
    [f.payment, f.groupId, f.amount, f.checkout],
  );
  if (!p) throw new Error('Payment already linked or changed');
  let contra = null;
  if (f.duplicate) {
    const {
      rows: [c],
    } = await db.query(
      `UPDATE contributions SET status='cancelled' WHERE id=$1 AND group_id=$2
      AND member_id=$3 AND amount=$4 AND payment_id IS NULL AND status='completed'
      AND mpesa_receipt_number IS NULL RETURNING journal_entry_id,group_membership_id`,
      [f.recovery, f.groupId, f.member, f.amount],
    );
    expect(c).toBeDefined();
    const {
      rows: [je],
    } = await db.query(
      `INSERT INTO journal_entries(group_id,entry_date,reference,description,status,
      created_by,posted_by,posted_at,member_id,group_membership_id,is_test)
      SELECT group_id,(now() AT TIME ZONE 'Africa/Nairobi')::date,$3,'Duplicate recovery contra','posted',
        $4,$5,now(),$6,$7,false FROM journal_entries
      WHERE id=$1 AND group_id=$2 AND status='posted' AND NOT is_test AND reference=$8
      RETURNING id,entry_date::text`,
      [
        c.journal_entry_id,
        f.groupId,
        'FIN-TEST-' + f.payment,
        maker,
        checker,
        f.member,
        c.group_membership_id,
        f.checkout,
      ],
    );
    contra = je.id;
    const lines = await db.query(
      `INSERT INTO journal_lines(group_id,journal_entry_id,account_id,debit,credit,entry_date)
      SELECT group_id,$1,account_id,credit,debit,$2 FROM journal_lines WHERE journal_entry_id=$3 AND group_id=$4`,
      [contra, je.entry_date, c.journal_entry_id, f.groupId],
    );
    expect(lines.rowCount).toBe(2);
  }
  const kept = await db.query(
    `UPDATE contributions SET payment_id=$1,mpesa_receipt_number=$2
    WHERE id=$3 AND group_id=$4 AND member_id=$5 AND amount=$6 AND payment_id IS NULL AND status='completed'
    AND mpesa_receipt_number IS NOT DISTINCT FROM $7::text`,
    [f.payment, f.receipt, f.keep, f.groupId, f.member, f.amount, f.duplicate ? f.receipt : null],
  );
  expect(kept.rowCount).toBe(1);
  const stk = await db.query(
    `UPDATE mpesa_stk_requests SET contribution_id=$1
    WHERE id=$2 AND group_id=$3 AND contribution_id=$4 AND status='completed' RETURNING completed_at`,
    [f.keep, f.stk, f.groupId, f.recovery],
  );
  expect(stk.rowCount).toBe(1);
  const txn = await db.query(
    `UPDATE mpesa_transactions SET status='completed',mpesa_receipt_number=$1,completed_at=$2
    WHERE id=$3 AND group_id=$4 AND status='pending' AND mpesa_receipt_number IS NULL AND NOT is_test AND amount=$5`,
    [f.receipt, stk.rows[0].completed_at, f.txn, f.groupId, f.amount],
  );
  expect(txn.rowCount).toBe(1);
  await db.query("UPDATE payments SET allocation_status='allocated',mpesa_receipt_number=$1 WHERE id=$2", [
    f.receipt,
    f.payment,
  ]);
  const detail = { rehearsal: true, maker, checker, contra, recovery: f.recovery, retained: f.keep };
  await db.query("INSERT INTO payment_events(payment_id,event,actor,detail) VALUES($1,'allocated',$2,$3)", [
    f.payment,
    checker,
    detail,
  ]);
  await db.query(
    `INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id,new_values)
    VALUES($1,$2,'finance.correction.rehearsal','payment',$3,$4)`,
    [f.groupId, checker, f.payment, detail],
  );
}

beforeEach(resetDatabase);
afterAll(resetDatabase);

it('rehearses two duplicate corrections and seven links, detects drift and rolls back all changes', async () => {
  const groups: { groupId: string; officerId: string; checker: string }[] = [];
  for (let i = 0; i < 3; i++) {
    const g = await createTestGroup('treasurer');
    groups.push({ ...g, checker: await addGroupOfficer(g.groupId, g.officerId, 'chairperson') });
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    const fixtures: Fixture[] = [];
    // Synthetic amounts reproduce batch counts and totals only.
    for (const [i, amount] of [50, 100, 100, 200, 300, 400, 500, 500, 500].entries()) {
      const group = groups[i % 3];
      fixtures.push(await seed(db, group.groupId, group.officerId, amount, i < 2));
    }
    const review = async () => (await db.query<Review>(report)).rows;
    const scope = await review();
    expect(scope).toHaveLength(9);
    expect(scope.every((r) => r.recovered && r.transaction_status === 'pending')).toBe(true);
    expect(scope.filter((r) => r.finding === 'duplicate posted journals')).toHaveLength(2);
    expect(scope.filter((r) => r.finding === 'posted contribution missing payment link')).toHaveLength(7);
    const totals = async () =>
      (
        await db.query(`SELECT
      (SELECT sum(amount) FROM contributions WHERE status='completed') AS contributions,
      (SELECT sum(balance) FROM accounts WHERE account_code='1001') AS cash,
      (SELECT -sum(balance) FROM accounts WHERE account_code='4001') AS income,
      (SELECT sum(amount) FROM payments WHERE status='completed') AS payments,
      (SELECT count(*)::int FROM contributions WHERE payment_id IS NOT NULL) AS linked`)
      ).rows[0];
    const before = await totals();
    expect(before).toMatchObject({ contributions: '2800.00', payments: '2650.00', linked: 0 });
    await db.query('SAVEPOINT rehearsal');
    await db.query("UPDATE payments SET status='failed' WHERE id=$1", [fixtures[0].payment]);
    expect(fingerprint(await review())).not.toBe(fingerprint(scope));
    await db.query('ROLLBACK TO rehearsal');
    const apply = async (i: number) => {
      const g = groups[i % 3];
      await correctFixture(db, fixtures[i], g.officerId, g.checker);
    };
    await expect(correctFixture(db, fixtures[0], groups[0].officerId, groups[0].officerId)).rejects.toThrow(
      'Separate reviewers',
    );
    await apply(0);
    await expect(apply(0)).rejects.toThrow('already linked');
    await db.query('ROLLBACK TO rehearsal');
    expect(await totals()).toEqual(before);
    expect(fingerprint(await review())).toBe(fingerprint(scope));
    for (let i = 2; i < 9; i++) await apply(i);
    expect(await totals()).toEqual({ ...before, linked: 7 });
    await apply(0);
    await apply(1);
    await db.query('SET CONSTRAINTS ALL IMMEDIATE');
    const after = await totals();
    expect(after).toMatchObject({ contributions: '2650.00', payments: '2650.00', linked: 9 });
    expect(Number(before.cash) - Number(after.cash)).toBe(150);
    expect(Number(before.income) - Number(after.income)).toBe(150);
    for (const group of groups) {
      const expected = fixtures.filter((f) => f.groupId === group.groupId).reduce((sum, f) => sum + f.amount, 0);
      const {
        rows: [member],
      } = await db.query(
        `SELECT sum(amount) AS total
        FROM contributions WHERE group_id=$1 AND member_id=$2 AND status='completed'`,
        [group.groupId, group.officerId],
      );
      expect(member.total).toBe(expected.toFixed(2));
    }
    const {
      rows: [proof],
    } = await db.query(`SELECT
      (SELECT count(DISTINCT resource_id)::int FROM audit_logs WHERE action='finance.correction.rehearsal') audited,
      (SELECT count(*)::int FROM payment_events WHERE event='allocated') events,
      (SELECT count(*)::int FROM journal_entries WHERE status='posted' AND reference LIKE 'FIN-TEST-%') contras,
      (SELECT count(*)::int FROM contributions WHERE status='cancelled') cancelled,
      (SELECT count(*)::int FROM journal_entries WHERE status='posted' AND reference NOT LIKE 'FIN-TEST-%') originals`);
    expect(proof).toEqual({ audited: 9, events: 9, contras: 2, cancelled: 2, originals: 11 });
    expect(await review()).toEqual([]);
    expect(
      (
        await db.query(`SELECT p.id FROM payments p JOIN contributions c ON c.payment_id=p.id
      JOIN mpesa_stk_requests s ON s.contribution_id=c.id AND s.checkout_request_id=p.mpesa_checkout_request_id
      JOIN mpesa_transactions t ON t.id=s.mpesa_transaction_id
      WHERE p.mpesa_receipt_number=c.mpesa_receipt_number AND p.mpesa_receipt_number=t.mpesa_receipt_number
      AND t.status='completed' AND c.status='completed' AND p.allocation_status='allocated'`)
      ).rowCount,
    ).toBe(9);
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
});
