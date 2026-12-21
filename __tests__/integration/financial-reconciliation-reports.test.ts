import { readFileSync } from 'node:fs';
import { createTestGroup } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';

beforeEach(resetDatabase);
afterAll(resetDatabase);

it('distinguishes a resolved routing decision from a completed payment and an unmatched test marker', async () => {
  const { groupId } = await createTestGroup('treasurer');
  await rawQuery(`INSERT INTO mpesa_callbacks(callback_type,body)
    SELECT 'c2b_confirmation',jsonb_build_object('TransID',ref,'TransAmount','100.00')
    FROM (VALUES ('TEST'),('ROUTED0001'),('PAID000001')) AS sample(ref)`);
  await rawQuery(
    `INSERT INTO payments(group_id,amount,payment_method,status,mpesa_receipt_number)
    VALUES($1,100,'mpesa','completed','PAID000001')`,
    [groupId],
  );
  await rawQuery(`INSERT INTO mpesa_unrouted(receipt,phone,amount,bill_ref,reason,raw_payload,resolved)
    VALUES('ROUTED0001','254700000000',100,'TEST','unknown_member','{}',true)`);
  const rows = await rawQuery(readFileSync('scripts/ops/reconcile-c2b-receipts.sql', 'utf8'));
  expect(rows.map((row) => row.finding).sort()).toEqual([
    'matched payment',
    'matched resolved routing',
    'unmatched test marker',
  ]);
});

it('reports the grace cutoff and separately identifies an unconsumed subscription payment', async () => {
  const { groupId } = await createTestGroup('treasurer');
  const report = readFileSync('scripts/ops/reconcile-subscription-coverage.sql', 'utf8');
  await rawQuery(
    `UPDATE subscriptions SET next_billing_date=(now() AT TIME ZONE 'Africa/Nairobi')::date-6,
    grace_period_days=7 WHERE group_id=$1`,
    [groupId],
  );
  expect(await rawQuery(report)).toEqual([]);
  await rawQuery(`UPDATE subscriptions SET next_billing_date=next_billing_date-1 WHERE group_id=$1`, [groupId]);
  await rawQuery(
    `INSERT INTO mpesa_stk_requests(group_id,checkout_request_id,merchant_request_id,phone,
    amount,account_reference,description,purpose,status,plan_type,product)
    VALUES ($1,'review_checkout','review_merchant','254700000000',1,'SUBSCRIPT','test','subscription','completed','starter','kitabu_yetu')`,
    [groupId],
  );
  await rawQuery(
    `INSERT INTO payments(group_id,amount,payment_method,status,mpesa_checkout_request_id)
    VALUES ($1,1,'mpesa','completed','review_checkout')`,
    [groupId],
  );
  expect((await rawQuery(report)).map((row) => row.finding).sort()).toEqual([
    'check original payment',
    'checkout without activation',
  ]);
});
