import { pool } from '@/lib/db';
import { anchors, movementCheck, recordRequest, recordResult } from '@/lib/services/wallet-control';

it('isolates matched snapshots and splits physical cash from settled wallet movements', async () => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(`
      CREATE TEMP TABLE mpesa_wallet_snapshots (LIKE public.mpesa_wallet_snapshots INCLUDING ALL);
      CREATE TEMP TABLE accounts(id int,group_id int,account_code text);
      CREATE TEMP TABLE journal_entries(id int primary key,group_id int,reference text,status text,is_test boolean,posted_at timestamptz,created_at timestamptz);
      CREATE TEMP TABLE journal_lines(journal_entry_id int,account_id int,debit numeric,credit numeric);
      CREATE TEMP TABLE contributions(id int,group_id int,journal_entry_id int,status text,payment_method text,mpesa_receipt_number text,amount numeric,created_at timestamptz);
      CREATE TEMP TABLE loans(group_id int,journal_entry_id int,payment_method text);
      CREATE TEMP TABLE organization_disbursements(group_id int,group_journal_entry_id int,payment_method text);
      CREATE TEMP TABLE mpesa_transactions(id int,group_id int,mpesa_receipt_number text,status text,is_test boolean,completed_at timestamptz,amount numeric,direction text,transaction_type text,raw_request jsonb,raw_response jsonb);
      INSERT INTO accounts VALUES(1,1,'1001');
      INSERT INTO journal_entries VALUES (1,1,'external','posted',false,null,'2026-01-02'),(2,1,'UA12345678','posted',false,null,'2026-01-02');
      INSERT INTO journal_lines VALUES(1,1,400000,0),(2,1,170,0);
      INSERT INTO organization_disbursements VALUES(1,1,'cash');
      INSERT INTO contributions VALUES(1,1,2,'completed','mpesa','UA12345678',170,'2026-01-02');
      INSERT INTO mpesa_transactions VALUES
       (1,1,'UA12345678','completed',false,'2026-01-02',170,'inbound','stk_push',null,null),
       (2,1,'UA12345679','completed',false,'2026-01-04',20,'inbound','stk_push',null,null),
       (3,1,'UA12345670','completed',true,'2026-01-02',999,'inbound','stk_push',null,null),
       (4,1,'UA12345671','completed',false,'2026-01-01',300,'inbound','stk_push',null,null);
    `);
    const scope = ['production', '123456'];
    const pair = [...scope, 'origin', 'conversation'];
    const start = new Date(Date.now() - 60000);
    await db.query(recordResult, [...pair, 328]);
    await db.query(recordRequest, [...scope, 'origin', 'wrong', start]);
    expect((await db.query(anchors, scope)).rows).toHaveLength(0);
    await db.query(recordRequest, [...pair, start]);
    await db.query(recordResult, [...pair, 999]);
    expect((await db.query(anchors, scope)).rows[0].available_kes).toBe('328.00');
    expect((await db.query(anchors, ['sandbox', '123456'])).rows).toHaveLength(0);
    const check = async () =>
      (await db.query(movementCheck, ['2026-01-01', '2026-01-03', '123456', true, '328', '498'])).rows[0];
    expect(await check()).toMatchObject({
      expected: '498.00',
      difference: '0.00',
      physical_cash: '400000',
      wallet_gl: '170',
    });
    expect(Number((await check()).exceptions)).toBe(0);
    await db.query("INSERT INTO contributions VALUES (2,1,null,'completed','mpesa','QWQWQW',20000,'2026-01-02')");
    expect(Number((await check()).exceptions)).toBe(1);
    await db.query(`INSERT INTO journal_entries VALUES (3,1,'UA12345678','posted',false,null,'2026-01-02');
      INSERT INTO journal_lines VALUES(3,1,170,0)`);
    expect(Number((await check()).exceptions)).toBe(2);
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
});
