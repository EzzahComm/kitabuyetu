# Kitabu Yetu — Deployment Guide (Vercel + Supabase)

## Stack

| Service                                    | Provider                  |
| ------------------------------------------ | ------------------------- |
| Frontend + API                             | Vercel (serverless)       |
| Database (PostgreSQL + RLS)                | Supabase                  |
| Redis (sessions, rate-limit, M-Pesa cache) | Upstash                   |
| Email                                      | Resend                    |
| SMS                                        | TextSMS (textsms.co.ke)   |
| Payments                                   | Safaricom Daraja (M-Pesa) |

---

## Part 1 — Supabase Setup

### 1a. Create project

1. Go to https://supabase.com and create a new project.
2. Note your **Project Ref** (e.g. `qztcgryhoanennsizcll`).

### 1b. Configure the two application connections

Use the Supabase **Connect → Transaction pooler** host for the intended project, on port 6543. Use separate passwords for the administrator and restricted tenant roles. Use the pooler's project-qualified usernames. Store the URLs in the corresponding Vercel environment and keep passwords out of Git and logs.

- `DATABASE_URL` uses `postgres.<project-ref>`.
- `TENANT_DATABASE_URL` uses `app_tenant.<project-ref>`. Verify that this role can log in and has neither superuser nor BYPASSRLS privileges.

On Vercel, `lib/db/supavisor-url.ts` also converts standard Supavisor session URLs to transaction mode. Keep tenant context and all tenant queries in one transaction. Use a separate direct or session connection for migrations. Preview overrides for the release branch must point to the same isolated database for both roles.

### 1c. Check migration history

Export the target's migration versions and names to a local JSON array. Run `python3 scripts/ops/migration-preflight.py /path/to/ledger.json`. Resolve unexpected versions and gaps before applying changes. Rehearse the reviewed pending SQL on a restored copy, check RLS and grants, and verify the live backup before an authorized rollout. Check the ledger again before promoting.

### 1d. Verify RLS

In the Supabase SQL editor run:

```sql
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

Every table should show `rowsecurity = true`.

---

## Part 2 — Upstash Redis

1. Go to https://console.upstash.com and create a free Redis database.
2. Copy the **ioredis** compatible URL (starts with `rediss://`).
3. Set it as `REDIS_URL` in Vercel environment variables.

---

## Part 3 — Generate secrets

Run these locally to generate strong secrets:

```bash
# JWT_SECRET and ENCRYPTION_KEY
openssl rand -hex 32

# WORKER_SECRET
openssl rand -hex 32
```

---

## Part 4 — Vercel Deployment

### 4a. Install Vercel CLI

```bash
npm install -g vercel@69.8.0
```

### 4b. Link the project

```bash
vercel link
```

### 4c. Set environment variables

Add every variable from `.env.example` in:  
**Vercel Dashboard → Project → Settings → Environment Variables**

Required variables:

| Variable                  | Where to get                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`            | Administrator pool, see section 1b                                                                                 |
| `TENANT_DATABASE_URL`     | Required for production and Vercel Preview. Use the restricted role from `scripts/ops/create-app-tenant-role.sql`. |
| `REDIS_URL`               | Upstash console → ioredis URL                                                                                      |
| `JWT_SECRET`              | `openssl rand -hex 32`                                                                                             |
| `ENCRYPTION_KEY`          | `openssl rand -hex 32`                                                                                             |
| `WORKER_SECRET`           | `openssl rand -hex 32`                                                                                             |
| `CRON_SECRET`             | `openssl rand -hex 32` (you choose — same value goes into Supabase pg_cron SQL)                                    |
| `MPESA_CONSUMER_KEY`      | Safaricom Daraja portal                                                                                            |
| `MPESA_CONSUMER_SECRET`   | Safaricom Daraja portal                                                                                            |
| `MPESA_SHORTCODE`         | Safaricom Daraja portal                                                                                            |
| `MPESA_PASSKEY`           | Safaricom Daraja portal                                                                                            |
| `MPESA_CALLBACK_BASE_URL` | `https://kitabuyetu.vercel.app` (no trailing slash, callback paths derived)                                        |
| `TEXTSMS_API_KEY`         | TextSMS Kenya dashboard                                                                                            |
| `TEXTSMS_PARTNER_ID`      | TextSMS Kenya dashboard                                                                                            |
| `RESEND_API_KEY`          | Resend dashboard                                                                                                   |
| `EMAIL_FROM`              | Verified sender address in Resend                                                                                  |
| `NEXT_PUBLIC_APP_URL`     | Your Vercel deployment URL                                                                                         |

### 4d. Validate and release

The Quality Gate runs `npm run test:giving-exports` before building on pull requests and pushes to main. The same check runs in `npm run ci`. Install Poppler (`poppler-utils` on Ubuntu) for local runs. The test renders both formats in memory from synthetic records and requires no database or payment credentials. On failure, use the logged category, contributor type, Rotary year and month to identify the selection. Blank filters mean all.

1. Verify the PR in Vercel Preview with isolated data and test providers. Check the signed-in tenant experience separately. Resolve the database preflight and confirm the previous live deployment ID before merging.
2. Use one production promoter. Before rollout, configure the Kitabu Yetu Vercel project to skip Git builds of main while retaining Preview builds. Check for shared repository consumers before changing any project setting. The GitHub production job cannot prevent an independent Vercel Git promotion.
3. The main-branch CI job checks the team, project and current commit, builds with `vercel deploy --prod --skip-domain`, and runs `node scripts/ops/release-smoke.mjs <deployment-url>` using Vercel authentication. A failed check or changed branch head stops promotion. The job promotes that exact build and repeats the checks on the public alias with `--live`.

### 4e. Verify the deployment

Confirm the public alias points to the promoted ID. The checks require application health, 47 distinct county codes, the Kitabu Yetu home page, a working Jobs board, Careers and Opportunities pages linking to Jobs, and an application-level 401 from unauthenticated cron. A login challenge or a temporary service error on any of the three listings pages fails verification. If checks fail after promotion, restore the previous deployment in this project, verify the alias and confirm database compatibility before resuming background jobs.

### 4f. Rotary and Subira static sites

The separate Verify public sites workflow checks both sites when their source or checks change. It does not deploy them. To reproduce a job with Node 26, start in `sites/rotary` or `sites/subira`. Run `npm ci`, `npm audit --omit=dev --audit-level=high`, `npm run typecheck`, `npm run build`, then `python3 ../../scripts/ops/verify-site.py`. Check the exported site identity, local assets, section links and Subira's pre-launch robots directives before promotion.

For Rotary, match the approved commit to the `rotarybungoma` deployment and verify `rotarybungoma.kitabuyetu.co.ke`. For Subira, check both the `subirainternational.vercel.app` origin and the public hostname. See [Subira publishing](sites/subira/README.md). Keep the previous deployment ID for each site so it can be restored independently.

---

## Part 5 — Supabase Scheduler (pg_cron + pg_net)

> **Why not Vercel Cron?**  
> Vercel Hobby plan limits cron jobs to once per day.  
> Supabase pg_cron runs in the database itself — no plan restrictions.

### 5a. Enable extensions

In **Supabase Dashboard → Database → Extensions**, enable:

- `pg_cron`
- `pg_net`

### 5b. Run the job queue migration

```bash
supabase db push
```

This applies `supabase/migrations/20260526120000_041_job_queue.sql` which creates the `job_queue` and `job_logs` tables.

### 5c. Schedule the cron job

Open **Supabase Dashboard → SQL Editor** and run:

```sql
SELECT cron.schedule(
  'kitabuyetu-every-5-min',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url     := 'https://YOUR-APP.vercel.app/api/cron',
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer YOUR_CRON_SECRET'
               ),
    body    := jsonb_build_object('source', 'pg_cron')::text
  );
  $$
);
```

Replace `YOUR-APP.vercel.app` with your actual Vercel domain and `YOUR_CRON_SECRET` with the value from Step 4c.

### 5c-1. Schedule cron.job_run_details pruning

`cron.job_run_details` has no retention of its own — with a 5-minute job
running 288 times/day, it grows ~30 MB/month of history nothing reads
(docs/audits/optimization-2026-09/verified/
postgres-schema-indexing-and-storage-eff.json). Same reasoning as migration
042's header comment: this touches the `cron` schema, which CI's plain
Postgres doesn't have, so it's a runtime step here rather than a migration.
Run once per environment (Supabase Dashboard → SQL Editor):

```sql
SELECT cron.schedule(
  'kitabuyetu-prune-cron-job-run-details',
  '0 3 * * *',
  $$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days'$$
);
```

Live on production (project qztcgryhoanennsizcll) as of 2026-09-15: jobid 3,
runs nightly at 03:00 UTC. The existing ~47 MB of accumulated bloat at the
time this was added was reclaimed with a one-off `DELETE ... WHERE
start_time < now() - interval '7 days'` followed by `VACUUM FULL
cron.job_run_details` (52.9 MB → 1.15 MB); the same `VACUUM FULL` was also
run once on `net._http_response` (41.5 MB → 80 KB, pg_net's own 6-hour
cleanup DELETE was already correct — this table's problem was purely
historical bloat from before that started working). Both need to be run as
a role with ownership of the `net`/`cron` schemas' tables (owned by
`supabase_admin`) — confirmed the Supabase-managed `postgres` role can do
this directly via the SQL Editor / MCP despite `pg_roles.rolsuper = false`
and not being a member of `supabase_admin`, so no support ticket was
needed. If `VACUUM FULL` ever fails with a permission error on a different
project, that's the fallback to reach for.

### 5d. Verify the schedule

```sql
-- See all scheduled jobs
SELECT * FROM cron.job;

-- See recent execution history
SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 20;

-- See job queue state
SELECT status, count(*) FROM job_queue GROUP BY status;

-- See recent job logs
SELECT jq.type, jl.status, jl.message, jl.duration_ms, jl.created_at
FROM job_logs jl
JOIN job_queue jq ON jq.id = jl.job_id
ORDER BY jl.created_at DESC LIMIT 50;
```

### 5e. Update the URL after redeployment

If your Vercel domain changes:

```sql
SELECT cron.alter_job(
  job_id  := (SELECT jobid FROM cron.job WHERE jobname = 'kitabuyetu-every-5-min'),
  command := $$
    SELECT net.http_post(
      url     := 'https://NEW-DOMAIN.vercel.app/api/cron',
      headers := jsonb_build_object(
                   'Content-Type',  'application/json',
                   'Authorization', 'Bearer YOUR_CRON_SECRET'
                 ),
      body    := jsonb_build_object('source', 'pg_cron')::text
    );
  $$
);
```

### 5f. Pause / resume

```sql
-- Pause
SELECT cron.alter_job(
  job_id := (SELECT jobid FROM cron.job WHERE jobname = 'kitabuyetu-every-5-min'),
  active := false
);

-- Resume
SELECT cron.alter_job(
  job_id := (SELECT jobid FROM cron.job WHERE jobname = 'kitabuyetu-every-5-min'),
  active := true
);
```

---

## Part 6 — M-Pesa Go-Live

- [ ] Set `MPESA_ENV=production` in Vercel env vars
- [ ] Update shortcode + passkey to production values
- [ ] Ensure `MPESA_CALLBACK_BASE_URL` is your production Vercel URL (HTTPS, no trailing slash)
- [ ] Register callback URL (one-time): `POST /api/v1/mpesa/register-urls` with your Bearer token
- [ ] Vercel deployment IPs are dynamic — do NOT whitelist Vercel IPs at Safaricom.  
      Safaricom's IP whitelist is applied at **our** callback (we validate their IPs, not the reverse).

---

## Part 7 — Email (Resend)

1. Add and verify your sending domain in Resend.
2. Set SPF, DKIM, DMARC records in your DNS.
3. Set `EMAIL_FROM` to an address at your verified domain.

---

## Quick reference

```bash
# Tail production logs
vercel logs --prod

# Check a release after promotion (section 4e)
node scripts/ops/release-smoke.mjs --live

# Trigger cron manually (uses WORKER_SECRET — separate from CRON_SECRET)
curl -X POST https://kitabuyetu.vercel.app/api/v1/workers/cron \
  -H "Authorization: Bearer YOUR_WORKER_SECRET"

# Trigger via the pg_cron endpoint (uses CRON_SECRET)
curl -X POST https://kitabuyetu.vercel.app/api/cron \
  -H "Authorization: Bearer YOUR_CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"source":"manual"}'

# Inspect job queue in Supabase SQL Editor
# SELECT status, count(*) FROM job_queue GROUP BY status;
# SELECT * FROM job_logs ORDER BY created_at DESC LIMIT 50;
```

## Migration and runtime alignment

The root application targets Node 24.x, matching the main Vercel project and CI major. Check the function runtime after promotion. Independently built sites retain their own engines. Supabase pg_cron owns the five-minute application schedule.

Use the single-file runner `scripts/ops/apply-migration.ts` for repository migrations. The migration ledger is shared with EC/Nexus. Keep unrelated records outside the Kitabu Yetu migration sequence. Never bulk repair history or replay by comparing timestamp lists alone.

With `--apply`, the runner locks the shared migration ledger before checking history and releases it at transaction end. Other ledger writers, including EC/Nexus, may wait for the migration to finish. Schedule long migrations accordingly. Dry runs use a read-only query and may reflect an earlier committed state.

The hosted version 20261228160810 corresponds to 20261223155400_262_vendor_phone_approval.sql. The recorded SQL and both live wa_payment_gate triggers were verified on 2026-12-30. The runner recognizes this specific alias only with matching SQL. A name collision, changed statement, split SQL array or missing history text requires manual comparison. Do not rewrite the ledger or rerun the trigger DDL to resolve a timestamp difference.

For each Vercel target verify the admin and tenant DSNs point to the intended isolated database with separate roles, validate the runtime schema in lib/env.ts, and run the messaging preflight in the intended environment. A staging project can receive production-target deployments. Check that scope separately from preview. Keep live sends and payouts disabled in test environments. Never print secret values in CI.
