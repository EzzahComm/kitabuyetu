# Kitabu Yetu Knowledge & Opportunities Hub — foundation

## Product boundary (approved 2026-12-16)

The owner, publisher and initial operator is **Kitabu Yetu itself**. The hub is
public discovery on the canonical Kitabu Yetu website, not an Enterprise plan,
group workspace, tenant feature, white-label service or partner integration.
Anyone may eventually browse the public website, but no customer is entitled
to administer, embed, replicate or receive the hub as part of their portal.
Future replication requires a separately approved design, entitlement, rights
review, tenant isolation and cost allocation. No organization ID, tenant
grant, tenant feature flag or partner API is introduced here.

## Phase 0 evidence

- Primary application: EzzahComm/kitabuyetu, base
  dc5142bd2540f0d5e284af893a377fdb37742672.
- CI/CD run 49778961824 showed successful Vercel production deploy and
  health, registration, homepage and cron authentication smoke tests.
  CodeQL run 49778962039 succeeded.
- Live Vercel/Supabase/Sanity quotas and applied production schema are
  unverified; dashboards must be reviewed before collecting or launching.
- No extra public subdomain, database service, queue or paid service planned.
  Pilot incremental budget ceiling: USD 10/month, not an authorization to buy.

## Phase 1 foundation

- Migration 252 creates the private `kitabu_hub` schema with source registry,
  normalized items, run history, review history and independently disabled
  collection and public serving controls. No tenant, API or service-role grants.
- Three documented API candidates are seeded **pending and disabled**.
  Source-specific permission and reuse conditions must be recorded by a
  platform super-admin before enabling even a pilot. No API is called.
- `lib/services/hub.service.ts` implements platform-super-admin-only source
  approvals, suspensions, publication review and control changes. All
  authoritative changes are transactional and reviewed through the audit table.
  These are internal functions, not exposed HTTP routes.
- The read projection excludes unreviewed, disabled-source, expired and
  stale rolling records and returns only public fields. Host gate is limited
  to kitabuyetu.co.ke and www.kitabuyetu.co.ke. Future HTTP callers must use
  the trusted effective hostname; never trust arbitrary client headers.
- Existing partner opportunities, internal vacancies, Sanity posts/events,
  tenant permission models, finance and operational cron stay unchanged.
- No automated source collection, public pages, admin UI, job schedule,
  automatic publication, cache, secrets or production mutation in this phase.

## Offline batch check

Run `npx tsx scripts/ops/check-hub-batch.ts < candidates.json` with a synthetic JSON array of up to 200 entries and 2 MiB. Use the migration's item field names with `source` set to a seeded source slug. Supply `external_id`, `kind`, `title`, `summary`, `publisher_name` and `original_url`. Include application links and dates as required for publication. Use ISO timestamps with an explicit offset or Z.

The command checks publisher hosts, field limits, deadlines and event dates in memory. It flags repeated external IDs within a source and repeated normalized original URLs within the batch. It preserves URL queries and fragments. Exit code 1 indicates invalid input or flagged entries. The report gives zero-based indexes for review. The command makes no network calls or database writes. A platform reviewer must still confirm reuse rights and editorial suitability.

## Next steps (not enabled)

1. Confirm hosting quotas, actual migration state, and provider rights.
   ReliefWeb approved appname is required; official EU funding and World
   Bank document API access must be reviewed. Never claim an API is approved
   merely because documentation exists.
2. Implement source-specific allowlists, safe DNS/redirect handling, bounded
   retries and response size, incremental sync, exact canonical URL and
   source-ID deduplication, normalized candidate validation and dry-run
   collectors. Build a dedicated least-privileged ingestion identity;
   no production DB administrator credentials in the worker.
3. Add protected platform-only admin UI and API using withSuperAdminRole.
   Preserve human review. Use isolated scheduled worker, not operational cron.
4. Build cached, paginated public routes and independent editorial resource
   filters; keep external applications on the original source and disclaim
   affiliation. Do not enable on enterprise hostnames or partnership APIs.
5. Run a supervised pilot, check source validity, deadlines, attribution,
   tenant isolation, quotas and workload, and obtain separate production
   approval. Only then consider trusted-source auto-publication.

Sources: https://apidoc.reliefweb.int/ ;
https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/support/apis ;
https://documents.worldbank.org/en/publication/documents-reports/api .
