-- Review disputed M-Pesa identities without reassigning a claim or posting money.
begin;
set local lock_timeout='5s';
set local search_path=pg_catalog;

create table communications.mpesa_reviews (
  id uuid primary key default gen_random_uuid(),
  topup_id uuid not null references communications.topups(id),
  outcome text not null check (outcome in ('duplicate','no_debit','external_refund')),
  evidence_id uuid not null check(evidence_id<>'00000000-0000-0000-0000-000000000000'::uuid),
  requested_by uuid not null references public.members,
  requested_at timestamptz not null default now(),
  decision text check (decision in ('approve','more_evidence','wrong_outcome')),
  decided_by uuid references public.members,
  decided_at timestamptz,
  check (num_nonnulls(decision,decided_by,decided_at) in (0,3)),
  check (requested_by <> decided_by)
);
alter table communications.mpesa_reviews enable row level security;
revoke all on communications.mpesa_reviews from public,anon,authenticated;
create unique index mpesa_pending_review on communications.mpesa_reviews(topup_id)
  where decision is null or decision='approve';
create index mpesa_case_history on communications.mpesa_reviews(topup_id,requested_at desc);
create index mpesa_case_order on communications.topups(created_at,id)
  where state in ('reconciliation_required','closed_uncredited');

-- An unbound attempt has no checkout to query. Never treat a missing
-- response as proof of a failed payment.
create view communications.mpesa_cases with (security_invoker=true) as
select t.id as topup_id,t.created_at as observed_at,coalesce(c.kind,'unbound') as kind
from communications.topups t left join communications.mpesa_conflicts c on c.topup_id=t.id
where t.state in ('reconciliation_required','closed_uncredited')
  and (c.topup_id is not null or t.checkout_id is null);
revoke all on communications.mpesa_cases from public,anon,authenticated;

create function communications.has_stk_success(attempt uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists (select 1 from public.mpesa_callbacks
    where callback_type='stk_push' and body->>'communicationAttempt'=attempt::text
      and body#>>'{Body,stkCallback,ResultCode}'='0')
$$;
revoke all on function communications.has_stk_success(uuid) from public,anon,authenticated;

alter table communications.topups drop constraint topups_state_check,
  add constraint topups_state_check check(state in ('initiated','pending','processing','confirmed',
  'credited','failed','cancelled','expired','reconciliation_required','reversed','closed_uncredited'));

-- The existing trigger still checks every key assignment and all money paths.
-- The sole exception below is a terminal, independently approved no-credit
-- transition with all identifiers unchanged.
create or replace trigger claim_topup after insert or update of receipt,checkout_id,merchant_id,state
  on communications.topups for each row when (new.state <> 'closed_uncredited')
  execute function communications.register_mpesa_keys();

create function communications.guard_mpesa_closure() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and old.state='closed_uncredited' then
    raise exception 'A closed dispute cannot be reopened or edited';
  end if;
  if new.state='closed_uncredited' and (
    tg_op <> 'UPDATE' or old.state <> 'reconciliation_required' or
    (old.receipt,old.checkout_id,old.merchant_id) is distinct from
    (new.receipt,new.checkout_id,new.merchant_id) or
    not exists (select 1 from communications.mpesa_reviews where topup_id=new.id and decision='approve') or
    exists (select 1 from communications.ledger where topup_id=new.id)
  ) then raise exception 'An approved uncredited dispute is required'; end if;
  return new;
end $$;
create trigger guard_mpesa_closure before insert or update on communications.topups
  for each row execute function communications.guard_mpesa_closure();

create function communications.check_mpesa_review() returns trigger
language plpgsql set search_path=pg_catalog as $$
declare
  payer uuid;
  reviewer uuid;
  case_kind text;
begin
  if tg_op='INSERT' then
    if new.decision is not null then raise exception 'A new proposal must be pending'; end if;
    new.requested_at := clock_timestamp();
    reviewer := new.requested_by;
  else
    if old.decision is not null or new.decision is null or
      (old.id,old.topup_id,old.requested_by,old.requested_at,old.outcome,old.evidence_id)
      is distinct from
      (new.id,new.topup_id,new.requested_by,new.requested_at,new.outcome,new.evidence_id)
    then raise exception 'Review history cannot be changed'; end if;
    new.decided_at := clock_timestamp();
    reviewer := new.decided_by;
  end if;
  select t.actor,c.kind into payer,case_kind from communications.topups t
    join communications.mpesa_cases c on t.id=c.topup_id
    where t.id=new.topup_id and t.state='reconciliation_required' and t.receipt is null for update of t;
  if case_kind='unbound' and (new.outcome<>'no_debit' or
     (coalesce(new.decision,'approve')='approve' and communications.has_stk_success(new.topup_id)))
  then raise exception 'Resolve the missing checkout with the provider'; end if;
  if payer is null or payer=reviewer or not exists (
    select 1 from public.members where id=reviewer and platform_role='super_admin' and is_active for share
  ) then raise exception 'An independent active administrator must review an open dispute'; end if;
  return new;
end $$;
create trigger check_review before insert or update on communications.mpesa_reviews
  for each row execute function communications.check_mpesa_review();
create trigger preserve_review before delete on communications.mpesa_reviews
  for each row execute function communications.immutable();

create function communications.record_mpesa_review() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if new.decision='approve' then
    update communications.topups set state='closed_uncredited',updated_at=now()
      where id=new.topup_id and state='reconciliation_required';
    if not found then raise exception 'Dispute no longer open'; end if;
  end if;
  insert into communications.audit(actor,action,target,details)
    values(coalesce(new.decided_by,new.requested_by),'mpesa_dispute_'||coalesce(new.decision,'propose'),
      new.topup_id,jsonb_build_object('review',new.id,'outcome',new.outcome,'evidence',new.evidence_id));
  return null;
end $$;
create trigger record_review after insert or update on communications.mpesa_reviews
  for each row execute function communications.record_mpesa_review();
revoke all on function communications.check_mpesa_review(),communications.record_mpesa_review(),
  communications.guard_mpesa_closure() from public,anon,authenticated;
commit;
