-- Run read-only after 232 on an isolated restore. All counts must be zero.
with sources(kind,provider_key,group_id,invoice_reference,topup_id) as (
    select 'receipt',mpesa_receipt_number,group_id,null::text,null::uuid from public.payments where mpesa_receipt_number is not null
    union select 'receipt',mpesa_receipt_number,group_id,null,null from public.mpesa_transactions where direction='inbound' and mpesa_receipt_number is not null
    union select 'checkout',mpesa_checkout_request_id,group_id,null,null from public.payments where mpesa_checkout_request_id is not null
    union select 'checkout',checkout_request_id,group_id,null,null from public.mpesa_stk_requests
    union select 'receipt',receipt,null,reference,null from public.enterprise_mpesa_receipts
    union select 'checkout',checkout_id,null,reference,null from public.enterprise_stk_attempts where checkout_id is not null
    union select 'receipt',receipt,null,null,id from communications.topups where receipt is not null
    union select 'checkout',checkout_id,null,null,id from communications.topups where checkout_id is not null
), expected(relation,trigger_name) as (
  values ('public.payments'::regclass,'claim_payment'),
    ('public.mpesa_transactions'::regclass,'claim_inbound'),
    ('public.mpesa_stk_requests'::regclass,'claim_stk'),
    ('public.enterprise_mpesa_receipts'::regclass,'claim_invoice_receipt'),
    ('public.enterprise_stk_attempts'::regclass,'claim_invoice_checkout'),
    ('communications.topups'::regclass,'claim_topup')
), unmapped as (
  select * from sources
  except select kind,provider_key,group_id,invoice_reference,topup_id from communications.mpesa_claims
)
select
  (select count(*) from unmapped) as missing_or_mismatched_claims,
  (select count(*) from expected e where not exists(
    select 1 from pg_trigger g where g.tgrelid=e.relation and g.tgname=e.trigger_name
    and g.tgenabled in ('O','A') and g.tgfoid='communications.register_mpesa_keys()'::regprocedure
  )) as inactive_claim_triggers,
  (select count(*) from communications.topups t
    where (t.state='closed_uncredited') is distinct from exists(
      select 1 from communications.mpesa_reviews where topup_id=t.id and decision='approve'
    ) or (t.state='closed_uncredited' and exists(
      select 1 from communications.ledger where topup_id=t.id
    ))) as invalid_closures,
  (select count(*) from communications.reconciliation
    where available_difference<>0 or reserved_difference<>0 or promotional_difference<>0) as wallet_differences,
  (select count(*) from pg_roles r where rolname in ('anon','authenticated','app_tenant') and (
    has_schema_privilege(r.oid,'communications','USAGE') or
    has_table_privilege(r.oid,'communications.mpesa_claims','SELECT, INSERT, UPDATE, DELETE') or
    has_table_privilege(r.oid,'communications.mpesa_conflicts','SELECT, INSERT, UPDATE, DELETE') or
    has_table_privilege(r.oid,'communications.mpesa_reviews','SELECT, INSERT, UPDATE, DELETE')
  )) as unexpected_role_grants;
