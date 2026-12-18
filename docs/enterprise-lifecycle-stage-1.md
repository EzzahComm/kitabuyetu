# Enterprise trial policy and platform delivery

## Scope

Apply migration 238 before deploying the corresponding server code. It adds nullable policy metadata without backfilling historical coverage. Records without metadata retain their original dates. Do not infer start dates or reset existing pilots. Plan changes do not enrol customers.

The super-admin POST endpoint at /api/admin/organizations accepts an optional trialPolicy of standard (default) or pilot. Pilot requests require ENTERPRISE_PILOTS_ENABLED=true. Durations come only from server configuration in .env.example. The API creates the organisation, coverage, default accounts, audit entry and assigned plan in one transaction. The separate registration RPC retains its existing seven-day database default.

For newly enrolled organisations the start is transaction time. The end is exclusive, seven or sixty periods of 24 hours later. Lead and grace days are snapshots for subsequent lifecycle work. Stage 1 does not schedule advance invoices, send reminders or change grace-period access. A confirmed settlement extends from the latest of current time, paid coverage and trial expiry.

## Delivery operations

Keep PLATFORM_CLICKUP_ENABLED, PLATFORM_SLACK_ENABLED and PLATFORM_SHEETS_ENABLED false until a provider adapter is registered and tested. No external adapters ship in Stage 1. Disabled destinations receive no jobs or retrospective replay. Use synthetic records and test providers only during validation.

The platform uses the existing job queue as a transactional outbox. Each trial.started or invoice.settled event creates one receipt per enabled destination and a platform_delivery job in the same transaction. The latter event represents first full settlement, including combined partial receipts. No external requests run in financial transactions. The existing group payment dispatcher and organisation-configured webhooks retain their own scopes.

The provider must scope queries to organization_id, check entity ownership, use a strict field allowlist and complete within the worker budget. Use delivery.id as the idempotency key. Where a provider lacks idempotency, reconcile ambiguous outcomes against its remote identifiers before resending. The lease prevents concurrent claims for one minute. A crash after a provider accepts a request can still require reconciliation.

The existing processor retries failures with backoff for up to five attempts. Inspect outstanding rows with a platform administrator connection.

```sql
SELECT d.id, d.destination, d.event_type, d.created_at, d.lease_until,
       j.status, j.attempts
FROM platform_integration_deliveries d
LEFT JOIN job_queue j ON j.dedup_key = 'platform:' || d.id::text
WHERE d.delivered_at IS NULL
ORDER BY d.created_at;
```

Before retrying a terminal failure, verify remote state, resolve the failure, confirm the lease has expired and use the existing insertJob helper with the original delivery ID, original deduplication key and type platform_delivery. Never replay a payment to retry a notification.

## Rollback

Pause workers and producers and reconcile pending jobs before reverting code. Disable the four opt-in flags. Retain migration 238 after any use to preserve policy and delivery history. If unused, scripts/ops/rollback-238-unused.sql takes exclusive locks and refuses to drop fields or tables containing Stage 1 records. Never roll back an entitlement or confirmed payment as part of a code rollback.

## Verification

Use an isolated PostgreSQL database with repository bootstrap roles and migrations. Integration fixtures truncate data. Do not point these commands at a shared environment.

```sh
npm run typecheck -- --incremental false
npm run test:ci -- --maxWorkers=2
npm run test:integration -- --runTestsByPath __tests__/integration/enterprise-lifecycle.test.ts __tests__/integration/enterprise-trial-billing.test.ts __tests__/integration/organization-plans.test.ts
npm run test:integration:app-tenant
```
