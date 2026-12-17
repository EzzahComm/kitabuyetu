import { pool, withAdminDb } from '@/lib/db';
import { snapshotSql } from '@/lib/services/commercial-snapshot';

afterAll(async () => {
  await pool.end();
});
test('isolates platform receipts, active paid coverage, reversals and segment costs', async () => {
  await withAdminDb(async (db) => {
    await db.query(`
create temporary table payments(id int,amount numeric,created_at timestamptz default now(),payment_date timestamptz,currency text default 'KES',status text default 'completed',invoice_id int) on commit drop;
create temporary table subscriptions(payment_id int,product text,plan_type text,monthly_fee numeric,status text,started_at timestamptz,expires_at timestamptz,created_at timestamptz default now()) on commit drop;
create temporary table sms_credits(payment_id int) on commit drop;
create temporary table organization_sms_credits(payment_id int) on commit drop;
create temporary table invoices(id int,billing_account_id int) on commit drop;
create temporary table organization_subscriptions(organization_id int,status text,monthly_fee numeric) on commit drop;
create temporary table organizations(id int,is_active boolean) on commit drop;
create temporary table enterprise_coverage(organization_id int,paid_until timestamptz) on commit drop;
create temporary table enterprise_mpesa_receipts(amount numeric,received_at timestamptz) on commit drop;
create temporary table postings(debit text,credit text,mills bigint,created_at timestamptz default now()) on commit drop;
create temporary table campaign_withdrawals(platform_fee_amount numeric,status text,completed_at timestamptz) on commit drop;
create temporary table sms_usage_logs(provider text,segments int,settled_at timestamptz,sent_at timestamptz,created_at timestamptz default now(),billing_state text default 'consumed',channel text default 'sms') on commit drop;
create temporary table sms_provider_costs(provider text,unit_cost numeric,effective_from date,effective_to date,currency text default 'KES') on commit drop;
insert into payments(id,amount) values (1,3600),(2,100),(3,50000) ;
insert into subscriptions values(1,'kitabu_yetu','growth',300,'active',now(),now()+interval '1 year') ;
insert into sms_credits values(1),(2) ;
insert into organization_subscriptions values(1,'active',2999),(2,'active',4999) ;
insert into organizations values(1,true),(2,true) ;
insert into enterprise_coverage values(1,now()+interval '1 month'),(2,null) ;
insert into enterprise_mpesa_receipts values(2999,now()) ;
insert into postings values('prepaid','revenue',1500),('revenue','prepaid',500),('delivery_expense','provider_payable',750),('collections','prepaid',500000) ;
insert into sms_usage_logs(provider,segments) values('test',2),('unknown',3) ;
insert into sms_provider_costs values('test',0.5,current_date-2,null) ;
insert into campaign_withdrawals values(400,'completed',now()) ;
`);
    const run = async (enabled: boolean) => {
      const sql = snapshotSql(enabled, enabled)
        .replaceAll('public.', 'pg_temp.')
        .replaceAll('communications.', 'pg_temp.');
      return (await db.query(sql)).rows[0];
    };
    const data = await run(true);
    expect(data).toMatchObject({
      groups: '300',
      subscriptions: '3600',
      invoices: '0',
      topups: '100',
      organizations: '2999',
      enterprise: '2999',
      fees: '400',
      unpriced: '3',
    });
    expect(Number(data.sms_cost)).toBe(1);
    expect(Number(data.wa_net)).toBe(1);
    expect(Number(data.wa_cost)).toBe(0.75);
    expect(await run(false)).toMatchObject({
      organizations: null,
      enterprise: null,
      wa_net: null,
      wa_cost: null,
      groups: '300',
    });
  });
});
