-- One financial destination per Daraja collection identity. Legacy inbound
-- transactions and STK requests mirror the payments row for the same group.
-- Run in a maintenance window after checking for conflicting historical keys.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog;

create table communications.mpesa_claims (
  kind text not null check (kind in ('receipt', 'checkout')),
  provider_key text not null,
  canonical text generated always as (
    case when kind = 'receipt' then upper(btrim(provider_key)) else btrim(provider_key) end
  ) stored,
  group_id uuid references public.groups(id),
  invoice_reference text references public.enterprise_invoices(reference),
  topup_id uuid references communications.topups(id),
  check (num_nonnulls(group_id, invoice_reference, topup_id) = 1),
  primary key (kind, canonical)
);
alter table communications.mpesa_claims enable row level security;
revoke all on communications.mpesa_claims from public, anon, authenticated;
create index mpesa_claims_group on communications.mpesa_claims(group_id) where group_id is not null;
create index mpesa_claims_invoice on communications.mpesa_claims(invoice_reference) where invoice_reference is not null;
create index mpesa_claims_topup on communications.mpesa_claims(topup_id) where topup_id is not null;

-- A conflicted attempt stays on hold even if a later callback presents a
-- different identifier. Keep evidence private and separate from ownership.
create table communications.mpesa_conflicts (
  topup_id uuid primary key references communications.topups(id),
  kind text not null check (kind in ('receipt','checkout','merchant')),
  provider_key text not null,
  observed_at timestamptz not null default now()
);
alter table communications.mpesa_conflicts enable row level security;
revoke all on communications.mpesa_conflicts from public, anon, authenticated;
create trigger history before update or delete on communications.mpesa_conflicts
  for each row execute function communications.immutable();

-- A single unique index arbitrates concurrent inserts, including writers
-- which cannot see each other's uncommitted source rows. Only an exact
-- same-owner mirror may reuse an existing key. Never transfer a claim.
create function communications.claim_mpesa_key(
  key_kind text, raw_key text, owner_group uuid, owner_invoice text, owner_topup uuid
) returns void language plpgsql set search_path = pg_catalog as $$
begin
  if raw_key is null then return; end if;
  insert into communications.mpesa_claims(kind,provider_key,group_id,invoice_reference,topup_id)
  values (key_kind,raw_key,owner_group,owner_invoice,owner_topup)
  on conflict (kind,canonical) do nothing;
  if not found and not exists (
    select 1 from communications.mpesa_claims c
    where c.kind=key_kind
      and c.canonical=case when key_kind='receipt' then upper(btrim(raw_key)) else btrim(raw_key) end
      and c.provider_key=raw_key
      and (c.group_id,c.invoice_reference,c.topup_id)
          is not distinct from (owner_group,owner_invoice,owner_topup)
  ) then
    raise exception using errcode='KY231', message='M-Pesa collection identity conflict. Reconciliation required.';
  end if;
end $$;
revoke all on function communications.claim_mpesa_key(text,text,uuid,text,uuid) from public,anon,authenticated;

-- AFTER triggers also cover legacy retries, SQL repairs and concurrent writes.
-- A skipped INSERT ... ON CONFLICT must not create a claim.
create function communications.register_mpesa_keys() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare
  owner_group uuid;
  owner_invoice text;
  owner_topup uuid;
  checkout text;
  receipt text;
begin
  case tg_relid
    when 'public.payments'::regclass then
      owner_group := new.group_id;
      checkout := new.mpesa_checkout_request_id;
      receipt := new.mpesa_receipt_number;
    when 'public.mpesa_transactions'::regclass then
      if new.direction <> 'inbound' then return null; end if;
      owner_group := new.group_id;
      receipt := new.mpesa_receipt_number;
    when 'public.mpesa_stk_requests'::regclass then
      owner_group := new.group_id;
      checkout := new.checkout_request_id;
    when 'public.enterprise_mpesa_receipts'::regclass then
      owner_invoice := new.reference;
      receipt := new.receipt;
    when 'public.enterprise_stk_attempts'::regclass then
      owner_invoice := new.reference;
      checkout := new.checkout_id;
    when 'communications.topups'::regclass then
      if tg_op='UPDATE' and (
        (old.checkout_id is not null and old.checkout_id is distinct from new.checkout_id) or
        (old.merchant_id is not null and old.merchant_id is distinct from new.merchant_id) or
        (old.receipt is not null and old.receipt is distinct from new.receipt)
      ) then
        raise exception using errcode='KY231', message='Cannot replace a bound top-up identifier.';
      end if;
      if new.state <> 'reconciliation_required' and exists (
        select 1 from communications.mpesa_conflicts where topup_id=new.id
      ) then
        raise exception using errcode='KY231', message='Payment identity requires manual reconciliation.';
      end if;
      owner_topup := new.id;
      checkout := new.checkout_id;
      receipt := new.receipt;
    else raise exception 'Unexpected collection source';
  end case;
  perform communications.claim_mpesa_key('checkout',checkout,owner_group,owner_invoice,owner_topup);
  perform communications.claim_mpesa_key('receipt',receipt,owner_group,owner_invoice,owner_topup);
  return null;
end $$;
revoke all on function communications.register_mpesa_keys() from public,anon,authenticated;

-- Exclude writers until the historical snapshot and triggers commit together.
-- UNION collapses exact legacy mirrors. Any conflicting history aborts the
-- migration instead of assigning a winner or modifying historical records.
lock table public.payments, public.mpesa_transactions, public.mpesa_stk_requests,
  public.enterprise_mpesa_receipts, public.enterprise_stk_attempts, communications.topups
  in share row exclusive mode;
do $$
begin
  insert into communications.mpesa_claims(kind,provider_key,group_id,invoice_reference,topup_id)
    select 'receipt',mpesa_receipt_number,group_id,null::text,null::uuid from public.payments where mpesa_receipt_number is not null
    union select 'receipt',mpesa_receipt_number,group_id,null,null from public.mpesa_transactions where direction='inbound' and mpesa_receipt_number is not null
    union select 'checkout',mpesa_checkout_request_id,group_id,null,null from public.payments where mpesa_checkout_request_id is not null
    union select 'checkout',checkout_request_id,group_id,null,null from public.mpesa_stk_requests
    union select 'receipt',receipt,null,reference,null from public.enterprise_mpesa_receipts
    union select 'checkout',checkout_id,null,reference,null from public.enterprise_stk_attempts where checkout_id is not null
    union select 'receipt',receipt,null,null,id from communications.topups where receipt is not null
    union select 'checkout',checkout_id,null,null,id from communications.topups where checkout_id is not null;
exception when unique_violation then
  raise exception using errcode='KY231', message='Historical M-Pesa identities conflict. Reconcile before migration.';
end $$;

create trigger claim_payment after insert or update of mpesa_receipt_number,mpesa_checkout_request_id,group_id
  on public.payments for each row execute function communications.register_mpesa_keys();
create trigger claim_inbound after insert or update of mpesa_receipt_number,direction,group_id
  on public.mpesa_transactions for each row execute function communications.register_mpesa_keys();
create trigger claim_stk after insert or update of checkout_request_id,group_id
  on public.mpesa_stk_requests for each row execute function communications.register_mpesa_keys();
create trigger claim_invoice_receipt after insert or update of receipt,reference
  on public.enterprise_mpesa_receipts for each row execute function communications.register_mpesa_keys();
create trigger claim_invoice_checkout after insert or update of checkout_id,reference
  on public.enterprise_stk_attempts for each row execute function communications.register_mpesa_keys();
create trigger claim_topup after insert or update of receipt,checkout_id,merchant_id,state
  on communications.topups for each row execute function communications.register_mpesa_keys();
commit;
