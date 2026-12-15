# Controlled release

Separate group setup from paid delivery. Keep credentials out of the repository and PR.

## Group rollout

Use `COMMUNICATION_GROUP_ROLLOUT` in the intended deployment environment. Redeploy after changing server settings.

- `setup` opens setup to groups with wallet access enabled. Keep live payment, top-up, billing and sending switches off. This mode blocks new reservations, payment prompts and dispatch even if those switches change. Enable `COMMUNICATION_WALLET_ENABLED` and `COMMUNICATION_PRICING_ENABLED` for setup and verified estimates. No consent, credit, template or price is seeded.
- `pilot` (the default) restricts wallet access to explicit IDs. The production pilot uses the single-use limits below.
- `all` removes single-use pilot limits for group rollout. Require a successful isolated rehearsal, verified live pilot, finance approval and working signed inbound STOP handling before selecting it. Delivery requires `WHATSAPP_INBOUND_ENABLED=true`, the approved sender and all applicable billing and provider settings. Organization wallets still need explicit owner IDs.
- Any other value disables wallet access. To pause new spending and keep reconciliation running, use `setup` with the wallet enabled. Queued sends lose eligibility when claimed and release their holds. Reconcile any provider attempts already in progress.

Check **Admin → Communications → Group WhatsApp rollout** for active groups. Eligibility requires an active or trial Kitabu Yetu subscription and Communications and outreach access. Confirm the configured business and phone with Meta. Register an approved utility or marketing template for one group or the listed eligible groups. Verify the exact provider version, body, placeholders, language and purpose before submitting. Resolve duplicate active versions before retrying a batch.

Register a verified current Kenya rate for the template category starting at quantity one. Members enable WhatsApp in their profile and opt in per group and category under **Communications**. A matching active number is required before a group can request funding. Check wallet status, budget and payment limits separately. Setup readiness does not prove delivery, available funds or provider approval.

## Provider isolation

Production credentials require both VERCEL_ENV=production and MPESA_ENV=production. For a sandbox rehearsal use a dedicated test database and number. Set COMMUNICATION_TEST_SENDER_ID and COMMUNICATION_APPROVED_SENDER_ID to that same test phone ID only in the sandbox. The test sender cannot dispatch in production when identified there. Never copy production credentials to previews.

## Server configuration

| Setting                                                                                                                                                | Purpose                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| DATABASE_URL                                                                                                                                           | Existing trusted backend connection with rights to the unexposed schema                                                                     |
| TENANT_DATABASE_URL                                                                                                                                    | Existing restricted tenant pool, no communications grants                                                                                   |
| REDIS_URL, REDIS_TOKEN, CRON_SECRET                                                                                                                    | Existing rate limits, authenticated scheduler                                                                                               |
| COMMUNICATION_PILOT_IDS                                                                                                                                | Comma-separated exact owner UUIDs, no wildcard                                                                                              |
| COMMUNICATION_WALLET_ENABLED                                                                                                                           | Schema and wallet access, worker and financial callback processing                                                                          |
| COMMUNICATION_PRICING_ENABLED                                                                                                                          | Verified quoting                                                                                                                            |
| COMMUNICATION_BILLING_ENABLED, WHATSAPP_BILLING_ENABLED                                                                                                | Both required for new reservations                                                                                                          |
| COMMUNICATION_TOPUPS_ENABLED, COMMUNICATION_LIVE_PAYMENTS_ENABLED                                                                                      | Funding also requires enabled delivery and an available approved template and rate. Production shortcode requires both payment flags        |
| COMMUNICATION_MIN_KES, COMMUNICATION_MAX_KES                                                                                                           | Whole KES limits default to 100 and 5,000                                                                                                   |
| COMMUNICATION_REVIEW_HOURS                                                                                                                             | Deadline from scheduled or immediate dispatch, default 48, range 1–720                                                                      |
| COMMUNICATION_SPONSORSHIP_ENABLED                                                                                                                      | Approved organization allocations                                                                                                           |
| COMMUNICATION_AUTOMATION_ENABLED                                                                                                                       | Officer-scheduled campaigns within 24 hours only                                                                                            |
| WHATSAPP_LIVE_SENDS, WHATSAPP_TEMPLATE_SENDS_ENABLED                                                                                                   | Existing provider gate and explicit template gate                                                                                           |
| COMMUNICATION_APPROVED_SENDER_ID                                                                                                                       | Independently reviewed sender binding, must equal configured phone ID. Never approve a demo sender for customer billing                     |
| WHATSAPP_INBOUND_ENABLED                                                                                                                               | Restricted inbound metadata and opt-out handling                                                                                            |
| WHATSAPP_PHONE_ID, WHATSAPP_BUSINESS_ID, WHATSAPP_GRAPH_VERSION                                                                                        | Verified production sender, business account and supported version                                                                          |
| WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN                                                                                      | Secret-managed API access, signature validation and callback challenge                                                                      |
| MPESA_ENV, MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_BASE_URL, MPESA_CALLBACK_TOKEN, MPESA_DURABLE_ACK | Existing Daraja environment, checkout and durable callback configuration. Existing production credential prerequisites remain in lib/env.ts |

All new spending gates require explicit true and the applicable rollout scope. Absent values leave the feature off. There is no cash migration path for SMS. COMMUNICATION_SMS_MIGRATION_ENABLED and personal wallet activation are intentionally unsupported. No credentials alone can start billing.

## Gates

1. Review migrations 230 through 232 against the deployed schema and current main. Confirm verified backup, point-in-time recovery and isolated restore. Test the entire migration chain and least-privilege grants. Obtain explicit owner approval before any production DDL. Stop if the database role cannot use the private schema or an untrusted role can use it.
2. Deploy only in isolation. Keep payments and sends off. Check pricing simulation, month boundaries, membership revocation, tenant separation and dry quotes. Test with synthetic balances and isolated credentials. Never point a preview at customer data. Verify application usage of the existing scheduled cron endpoint.
3. Rotate all previously shared credentials in secure configuration. Confirm Meta business ownership, approved templates, sender, permissions, delegated access and signed webhook subscription. Verify Daraja callback token and query correlation on the sandbox. Use a separate synthetic database for test messages. Check shortcode limits, tax, retention and invoicing with finance and legal.
4. After explicit authorization, pilot only approved group and organization IDs with budgets. Use manual daily reconciliation. Observe error and duplicate counts, outbox backlog, held funds, unknown attempts, margin, opt-outs and provider quality. Scale only after separate owner sign-off and resolution of the tracker’s launch blockers.

## Backup and recovery

Follow the [encrypted database recovery procedure](DATABASE_RECOVERY.md). Record an independently recoverable full backup, validate the managed schemas and external storage, then record recovery and finance sign-off before production authorization. An application fixture alone leaves the release blocked.

## Receipt ownership migration

After 230, run [the read-only preflight](../../scripts/ops/preflight-mpesa-claims.sql) using a privileged session. Expect zero rows. Stop on any count, investigate in the restricted environment and obtain finance sign-off on any historical correction. Never select an owner by row age or silently discard duplicate history.

Rehearse 231 against a restored copy and measure write downtime. It locks six collection tables against writes for the backfill and trigger installation. The five-second lock timeout limits each wait for a lock. The backfill itself can take longer. Schedule an approved maintenance window with durable callback intake and pause collection writers. Any timeout or `KY231` aborts the migration. Recheck preflight before retrying.

Verify all six claim triggers are enabled, both new tables deny tenant access, and preflight still returns no conflicts. Resume existing collectors and monitor callbacks for conflicts. Apply 232 after 231 and before deploying the dispute queue. Rehearse a simultaneous claim, a wallet conflict and replay in isolation before considering activation.

## Review and post-migration checks

Migration 232 updates the top-up state constraint and claim trigger, adds a private review table, and installs the guards for reviewed closure. Budget a write pause on communications top-ups. Run [the read-only verification query](../../scripts/ops/verify-mpesa-claims.sql) on the isolated restore. Every count must be zero. Compare historical payment counts, totals and checksums with the pre-migration snapshot. Confirm that the actual tenant role is present for the privilege check. Confirm a payer cannot approve and that a second active administrator can return or approve a proposal. Watch for successful callbacks that contradict an earlier closure.

The synthetic PostgreSQL 17.6 rehearsal covers schema compatibility and behavior on fixtures. A production-derived restore remains required to measure real lock duration, verify private grants, check historical keys, and confirm backup recoverability. Keep all external clients and background workers disconnected on that restore.

## Rollback

If dispute handling must stop, remove access to the review operations and preserve all open and closed records. Keep a callback handler that recognizes `closed_uncredited` and escalates contradictory evidence. Restoring a handler without those checks could obscure new evidence.

Disable live sends, scheduled campaigns, new top-ups and new reservations first. Leave the wallet schema, callback validation, worker and authenticated replay available for in-flight work. Pending unsent jobs cancel on disabled preflight. Keep sponsor and payment evidence. Do not remove provider credentials until outstanding callbacks are reconciled. Roll application traffic to a compatible revision with settlement support after the queue drains. A rollback to a revision without the new callback branch requires a separate compatible callback receiver. Never drop tables, clear balances, delete ledger rows, restore over newer receipts or reissue prompts as a rollback step.

## Single-use production pilot

In pilot mode production permits one KES 100 prompt and one immediate, unsponsored utility reservation up to KES 1 including tax per authorized group wallet. Require verified cost, consent, and a matching registered payer phone. Set COMMUNICATION_PILOT_PAYER_ID and COMMUNICATION_PILOT_RECIPIENT_ID to verified member UUIDs, and COMMUNICATION_PILOT_TEMPLATE_ID to the approved internal template UUID. Keep identifiers in server configuration only. Use COMMUNICATION_SINGLE_USE_TEST=true to rehearse these limits with synthetic data. A failed prompt or released reservation still consumes its slot. Review evidence before any change to these limits.
