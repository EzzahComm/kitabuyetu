-- Server pool only. No PostgREST grants or tenant SQL write paths.
create schema communications;
revoke all on schema communications from public, anon, authenticated;

create table communications.wallets (
 id uuid primary key default gen_random_uuid(),
 group_id uuid unique references public.groups,
 organization_id uuid unique references public.organizations,
 user_id uuid unique references public.members,
 platform boolean unique check(platform),
 check(num_nonnulls(group_id,organization_id,user_id,platform)=1),
 currency text not null default 'KES' check(currency='KES'),
 status text not null default 'pending_activation' check(status in ('pending_activation','active','suspended','frozen','closed')),
 available bigint not null default 0 check(available>=0),
 reserved bigint not null default 0 check(reserved>=0),
 promotional bigint not null default 0 check(promotional>=0),
 daily_limit bigint check(daily_limit>=0),
 monthly_limit bigint check(monthly_limit>=0),
 threshold bigint not null default 20000 check(threshold>=0),
 preferred bigint not null default 10000 check(preferred>=10000),
 last_alert timestamptz,
 version bigint not null default 0,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 last_transaction timestamptz,
 unique(id,group_id), unique(id,organization_id)
);

create table communications.rates (
 id uuid primary key default gen_random_uuid(),
 version text not null unique,
 organization_id uuid references public.organizations,
 category text not null check(category in ('utility','authentication','marketing','service')),
 market text not null default 'KE',
 channel text not null default 'whatsapp',
 minimum_quantity integer not null default 1 check(minimum_quantity>0),
 rules jsonb not null,
 verified boolean not null default false,
 approved_by uuid references public.members,
 effective_at timestamptz not null default now(),
 expires_at timestamptz not null,
 check(expires_at>effective_at and (not verified or approved_by is not null))
);
create index communication_rate_lookup on communications.rates(channel,market,category,effective_at desc);
create table communications.templates (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null references public.groups,
 provider_id text not null,
 business_id text not null,
 sender_id text not null,
 name text not null, language text not null, version integer not null check(version>0),
 category text not null check(category in ('utility','authentication','marketing')),
 purpose text not null, variables text[] not null default '{}',
 body text not null, approved_by uuid not null references public.members,
 verified_at timestamptz not null, archived_at timestamptz,
 unique(group_id,name,language,version),unique(id,group_id)
);
create table communications.consents (
 id bigint generated always as identity primary key,
 group_id uuid not null, member_id uuid not null, phone text not null,
 category text not null check(category in ('utility','marketing','authentication')),
 allowed boolean not null, source text not null, recorded_at timestamptz not null default now(),
 foreign key(group_id,member_id) references public.group_members(group_id,member_id)
);
create index communication_consent_lookup on communications.consents(group_id,member_id,category,id desc);

create table communications.sponsorships (
 id uuid primary key default gen_random_uuid(),
 wallet_id uuid not null, organization_id uuid not null, group_id uuid not null,
 program_id uuid references public.funding_programs,
 foreign key(wallet_id,organization_id) references communications.wallets(id,organization_id),
 foreign key(organization_id,group_id) references public.organization_group_access(organization_id,group_id),
 monthly_limit bigint not null check(monthly_limit>0),
 recipient_limit int not null check(recipient_limit>0),
 category text not null, roles text[] not null, priority integer not null default 0,
 starts_at timestamptz not null default now(), ends_at timestamptz not null,
 approved_by uuid not null references public.members, revoked_at timestamptz,
 check(ends_at>starts_at), unique(id,wallet_id,group_id)
);
create index communication_sponsors on communications.sponsorships(group_id,category,priority desc);

create table communications.quotes (
 id uuid primary key default gen_random_uuid(),
 group_id uuid not null, actor uuid not null, wallet_id uuid not null references communications.wallets,
 sponsor_id uuid, own_group uuid generated always as (case when sponsor_id is null then group_id end) stored,
 foreign key(wallet_id,own_group) references communications.wallets(id,group_id),
 foreign key(sponsor_id,wallet_id,group_id) references communications.sponsorships(id,wallet_id,group_id),
 foreign key(group_id,actor) references public.group_members(group_id,member_id),
 template_id uuid not null, foreign key(template_id,group_id) references communications.templates(id,group_id),
 rate_id uuid not null references communications.rates, recipients jsonb not null,
 parameters text[] not null, unit_cents bigint not null check(unit_cents>0),
 tax_cents bigint not null check(tax_cents>=0 and tax_cents<unit_cents),
 cost_mills bigint not null check(cost_mills>=0),
 quantity int not null check(quantity between 1 and 1000 and quantity=jsonb_array_length(recipients)),
 created_at timestamptz not null default now(), expires_at timestamptz not null,
 unique(id,wallet_id)
);
create index communication_quote_group on communications.quotes(group_id,created_at desc);
-- Each intent is the reservation, durable outbox item and usage record.
create table communications.intents (
 id uuid primary key default gen_random_uuid(),
 quote_id uuid not null, wallet_id uuid not null,
 foreign key(quote_id,wallet_id) references communications.quotes(id,wallet_id),
 member_id uuid not null references public.members,
 message_id uuid unique references public.whatsapp_messages,
 dispatch text not null default 'queued' check(dispatch in ('queued','dispatching','accepted','sent','delivered','read','failed','cancelled','unknown')),
 billing text not null default 'reserved' check(billing in ('reserved','charged','released','review')),
 run_at timestamptz not null default now(), attempted_at timestamptz,
 deadline timestamptz not null, provider_id text unique,
 created_at timestamptz not null default now(), settled_at timestamptz,
 unique(quote_id,member_id),unique(id,wallet_id)
);
create index communication_queue on communications.intents(run_at,id) where dispatch='queued';
create index communication_deadline on communications.intents(deadline) where billing='reserved';
create index communication_budget on communications.intents(wallet_id,created_at);

create table communications.topups (
 id uuid primary key default gen_random_uuid(),
 wallet_id uuid not null references communications.wallets,
 actor uuid not null references public.members, request_id uuid not null,
 purpose text not null default 'communication_topup' check(purpose='communication_topup'),
 cents bigint not null check(cents>0 and cents%100=0), phone text not null,
 checkout_id text unique, merchant_id text unique, receipt text unique,
 state text not null default 'initiated' check(state in ('initiated','pending','processing','confirmed','credited','failed','cancelled','expired','reconciliation_required','reversed')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(wallet_id,request_id),unique(id,wallet_id)
);
create unique index communication_prompt on communications.topups(wallet_id,phone)
 where state in ('initiated','pending','processing','confirmed','reconciliation_required');
create table communications.events (
 event_key text primary key, provider_id text not null, sender_id text not null, business_id text not null,
 kind text not null, pricing_type text, category text, occurred_at timestamptz not null,
 received_at timestamptz not null default now(), intent_id uuid references communications.intents,
 resolution text not null default 'unmatched'
);
create index communication_unmatched on communications.events(provider_id) where resolution='unmatched';

create table communications.adjustments (
 id uuid primary key default gen_random_uuid(), wallet_id uuid not null references communications.wallets,
 requested_by uuid not null references public.members, reason text not null check(length(trim(reason))>=8),
 approved_by uuid references public.members check(approved_by<>requested_by),
 cents bigint not null check(cents>0), created_at timestamptz not null default now(), unique(id,wallet_id)
);
create table communications.ledger (
 id bigint generated always as identity primary key,
 wallet_id uuid not null references communications.wallets,
 kind text not null check(kind in ('credit','reserve','release','charge','reverse','promotion','refund')),
 amount bigint not null check(amount>0),
 tax bigint not null default 0 check(tax>=0 and tax<amount),
 cost_mills bigint not null default 0 check(cost_mills>=0),
 intent_id uuid,topup_id uuid,adjustment_id uuid,original bigint unique references communications.ledger,
 foreign key(intent_id,wallet_id) references communications.intents(id,wallet_id),
 foreign key(topup_id,wallet_id) references communications.topups(id,wallet_id),
 foreign key(adjustment_id,wallet_id) references communications.adjustments(id,wallet_id),
 actor uuid references public.members, reason text,
 available_after bigint not null, reserved_after bigint not null,
 created_at timestamptz not null default clock_timestamp(),
 check(num_nonnulls(intent_id,topup_id,adjustment_id,original)=1),
 check((kind='credit')=(topup_id is not null)),
 check((kind='promotion')=(adjustment_id is not null)),
 check((kind in ('reverse','refund'))=(original is not null)),
 check(kind in ('charge','reverse') or (tax=0 and cost_mills=0)),
 unique(topup_id), unique(adjustment_id)
);
create unique index communication_hold on communications.ledger(intent_id) where kind='reserve';
create unique index communication_final on communications.ledger(intent_id) where kind in ('charge','release');
create index communication_statement on communications.ledger(wallet_id,id desc);

create function communications.post_entry() returns trigger language plpgsql set search_path=pg_catalog,communications as $$
declare
 delta bigint := 0;
 held bigint := 0;
 promo bigint := 0;
begin
 perform 1 from wallets where id=new.wallet_id for update;
 -- Prevent side effects even if a future caller adds ON CONFLICT DO NOTHING.
 if exists(select 1 from ledger where id=new.id or topup_id=new.topup_id or adjustment_id=new.adjustment_id
      or original=new.original or (intent_id=new.intent_id and (kind='reserve')=(new.kind='reserve')))
 then raise exception 'Duplicate posting'; end if;
 case new.kind
 when 'credit' then
   if not exists(select 1 from topups where id=new.topup_id and state='credited' and receipt is not null and cents=new.amount)
     then raise exception 'Unverified funding'; end if;
   delta:=new.amount;
 when 'promotion' then
   if not exists(select 1 from adjustments where id=new.adjustment_id and approved_by is not null and cents=new.amount)
     then raise exception 'Approval required'; end if;
   promo:=new.amount;
 when 'reserve' then
   if not exists(select 1 from intents i join quotes q on q.id=i.quote_id join wallets w on w.id=i.wallet_id
     where i.id=new.intent_id and q.unit_cents=new.amount and i.billing='reserved' and i.dispatch='queued' and w.status='active' and q.expires_at>clock_timestamp())
     then raise exception 'Invalid hold'; end if;
   delta:=-new.amount; held:=new.amount;
 when 'charge','release' then
   if not exists(select 1 from ledger where kind='reserve' and intent_id=new.intent_id and amount=new.amount)
     then raise exception 'Invalid settlement'; end if;
   if new.kind='charge' and not exists(
    select 1 from intents i join quotes q on q.id=i.quote_id where i.id=new.intent_id and i.provider_id is not null
    and i.dispatch in ('delivered','read') and q.tax_cents=new.tax and q.cost_mills=new.cost_mills)
   then raise exception 'Missing delivery or price mismatch'; end if;
   held:=-new.amount;
   if new.kind='release' then delta:=new.amount; end if;
 when 'reverse','refund' then
   if not exists(select 1 from adjustments where entry_id=new.original and approved_by=new.actor and kind=new.kind)
    then raise exception 'Independent approval required'; end if;
   if new.actor is null or coalesce(length(trim(new.reason)),0)<8 or not exists(
    select 1 from ledger where id=new.original and wallet_id=new.wallet_id and amount=new.amount and tax=new.tax
    and kind=case new.kind when 'refund' then 'credit' else 'charge' end)
     then raise exception 'Invalid compensation'; end if;
   delta:=case new.kind when 'refund' then -new.amount else new.amount end;
 end case;
 update wallets set available=available+delta,reserved=reserved+held,promotional=promotional+promo,
   last_alert=case when available+delta>threshold then null else last_alert end,
   status=case when status='pending_activation' and new.kind='credit' then 'active' else status end,
   last_transaction=new.created_at,updated_at=now(),version=version+1 where id=new.wallet_id
   returning available,reserved into new.available_after,new.reserved_after;
 return new;
end $$;
create trigger communication_post before insert on communications.ledger for each row execute function communications.post_entry();

create function communications.immutable() returns trigger language plpgsql as $$
begin raise exception 'Immutable communication record'; end $$;
do $$
declare t text;
begin
 foreach t in array array['ledger','quotes','rates','consents'] loop
  execute format('create trigger history before update or delete on communications.%I for each row execute function communications.immutable()',t);
 end loop;
 for t in select tablename from pg_tables where schemaname='communications' loop
  execute format('alter table communications.%I enable row level security',t);
 end loop;
end $$;
-- Each row is a balanced debit/credit pair in KES mills.
create view communications.postings with (security_invoker=true) as
 select l.id,l.wallet_id,l.created_at,p.debit,p.credit,p.mills from communications.ledger l
 cross join lateral (values
 ('collections','prepaid',case when kind='credit' then amount*10 end),
 ('prepaid','collections',case when kind='refund' then amount*10 end),
 ('prepaid','revenue',case when kind='charge' then (amount-tax)*10 end),
 ('revenue','prepaid',case when kind='reverse' then (amount-tax)*10 end),
 ('prepaid','tax',case when kind='charge' then tax*10 end),
 ('tax','prepaid',case when kind='reverse' then tax*10 end),
 ('delivery_expense','provider_payable',case when kind='charge' then cost_mills end),
 ('promotion_expense','promo_credit',case when kind='promotion' then amount*10 end)
 ) p(debit,credit,mills) where p.mills>0;

create view communications.reconciliation with (security_invoker=true) as
 select w.id,w.available-coalesce(sum(case when l.kind in ('credit','release','reverse') then l.amount
 when l.kind in ('reserve','refund') then -l.amount else 0 end),0) available_difference,
 w.reserved-coalesce(sum(case when l.kind='reserve' then l.amount when l.kind in ('release','charge') then -l.amount else 0 end),0) reserved_difference,
 w.promotional-coalesce(sum(l.amount) filter(where l.kind='promotion'),0) promotional_difference
 from communications.wallets w left join communications.ledger l on l.wallet_id=w.id group by w.id;
revoke all on all tables in schema communications from public,anon,authenticated;
revoke all on all functions in schema communications from public,anon,authenticated;
alter table communications.quotes add column scheduled_at timestamptz;
alter table communications.events add column recipient_hash text;
alter table communications.topups add column environment text not null default 'sandbox'
 check(environment in ('sandbox','production'));
create table communications.audit (
 id bigint generated always as identity primary key, actor uuid not null references public.members,
 action text not null, target uuid not null, details jsonb not null default '{}',
 created_at timestamptz not null default now()
);
create table communications.inbox (
 provider_id text primary key, sender_id text not null, phone_hash text not null,
 group_id uuid references public.groups, member_id uuid references public.members,
 kind text not null, received_at timestamptz not null default now()
);
alter table communications.audit enable row level security;
alter table communications.inbox enable row level security;
create trigger history before update or delete on communications.audit for each row execute function communications.immutable();
create function communications.protect_template() returns trigger language plpgsql as $$
begin
 if old.archived_at is not null or new.archived_at is null or
 (to_jsonb(old)-'archived_at')<>(to_jsonb(new)-'archived_at') then raise exception 'Create a new template version'; end if;
 return new;
end $$;
create trigger protect_template before update on communications.templates for each row execute function communications.protect_template();
create unique index communication_template_current on communications.templates(group_id,name,language) where archived_at is null;
create index communication_event_review on communications.events(received_at) where resolution in ('unmatched','review');
create index communication_topup_review on communications.topups(state,updated_at);
create index communication_intent_quote on communications.quotes(sponsor_id) where sponsor_id is not null;
revoke all on all tables in schema communications from public,anon,authenticated;
revoke all on all functions in schema communications from public,anon,authenticated;
alter table communications.adjustments add column kind text not null default 'promotion' check(kind in ('promotion','reverse','refund','release'));
alter table communications.adjustments add column entry_id bigint references communications.ledger,add column hold_id uuid references communications.intents;
alter table communications.adjustments add constraint exact_reference check(
 (kind='release')=(hold_id is not null) and (kind in ('reverse','refund'))=(entry_id is not null));
create index communication_activity on communications.ledger(created_at);
create index communication_approval on communications.adjustments(created_at) where approved_by is null;

-- Identities and authorized amounts cannot be reassigned after reservation.
create function communications.protect_identity() returns trigger language plpgsql as $$
begin
 if (to_jsonb(old)-tg_argv)<>(to_jsonb(new)-tg_argv)
 then raise exception 'Immutable communication identity'; end if;
 return new;
end $$;
create trigger protect_intent before update on communications.intents for each row execute function
 communications.protect_identity('dispatch','billing','message_id','attempted_at','provider_id','settled_at');
create trigger protect_topup before update on communications.topups for each row execute function
 communications.protect_identity('checkout_id','merchant_id','receipt','state','updated_at');
create trigger protect_sponsorship before update on communications.sponsorships for each row execute function
 communications.protect_identity('revoked_at');
create trigger protect_approval before update on communications.adjustments for each row execute function
 communications.protect_identity('approved_by');
create function communications.protect_wallet() returns trigger language plpgsql as $$
begin
 if tg_op='INSERT' then
  if new.available<>0 or new.reserved<>0 or new.promotional<>0 then raise exception 'Wallet must start empty'; end if;
 elsif (new.group_id,new.organization_id,new.user_id,new.platform) is distinct from
       (old.group_id,old.organization_id,old.user_id,old.platform)
    or (pg_trigger_depth()=1 and (new.available,new.reserved,new.promotional)
        is distinct from (old.available,old.reserved,old.promotional))
 then raise exception 'Only ledger entries may change balances'; end if;
 return new;
end $$;
create trigger protect_balance before insert or update on communications.wallets for each row execute function communications.protect_wallet();
revoke all on all functions in schema communications from public,anon,authenticated;
create table communications.drafts (
 group_id uuid not null, actor uuid not null, template_id uuid not null,
 member_ids uuid[] not null check(cardinality(member_ids) between 1 and 1000),
 parameters text[] not null, expires_at timestamptz not null,
 primary key(group_id,actor),
 foreign key(group_id,actor) references public.group_members(group_id,member_id),
 foreign key(template_id,group_id) references communications.templates(id,group_id)
);
alter table communications.drafts enable row level security;
revoke all on communications.drafts from public,anon,authenticated;
create index communication_draft_expiry on communications.drafts(expires_at);
