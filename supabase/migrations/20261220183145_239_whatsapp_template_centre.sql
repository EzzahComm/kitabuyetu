create table communications.template_reviews (
 account text not null, name text not null, language text not null,
 draft jsonb not null, status text not null default 'DRAFT',
 provider_id text, provider_category text, checked_at timestamptz,
 primary key(account,name,language)
);
alter table communications.template_reviews enable row level security;
revoke all on communications.template_reviews from public,anon,authenticated;
