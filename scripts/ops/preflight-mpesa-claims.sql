-- Read-only after 230, before 231. Use a privileged session in the target
-- environment. Expect zero rows. Expose only counts, never customer keys.
with sources(kind,provider_key,group_id,invoice_reference,topup_id) as (
    select 'receipt',mpesa_receipt_number,group_id,null::text,null::uuid from public.payments where mpesa_receipt_number is not null
    union select 'receipt',mpesa_receipt_number,group_id,null,null from public.mpesa_transactions where direction='inbound' and mpesa_receipt_number is not null
    union select 'checkout',mpesa_checkout_request_id,group_id,null,null from public.payments where mpesa_checkout_request_id is not null
    union select 'checkout',checkout_request_id,group_id,null,null from public.mpesa_stk_requests
    union select 'receipt',receipt,null,reference,null from public.enterprise_mpesa_receipts
    union select 'checkout',checkout_id,null,reference,null from public.enterprise_stk_attempts where checkout_id is not null
    union select 'receipt',receipt,null,null,id from communications.topups where receipt is not null
    union select 'checkout',checkout_id,null,null,id from communications.topups where checkout_id is not null
), collisions as (
  select kind, case when kind='receipt' then upper(btrim(provider_key))
                    else btrim(provider_key) end as canonical
  from sources
  group by 1,2 having count(*) > 1
)
select kind, count(*) as conflicting_identifiers
from collisions group by kind order by kind;
