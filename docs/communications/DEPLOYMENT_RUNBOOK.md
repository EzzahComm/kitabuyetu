# Controlled release

Current disposition is engineering review only. No production migration, live payment, outbound message or automatic activation is authorized. No credentials belong in the repository or PR.

## Server configuration

| Setting | Purpose |
|---|---|
| DATABASE_URL | Existing trusted backend connection with rights to the unexposed schema |
| TENANT_DATABASE_URL | Existing restricted tenant pool, no communications grants |
| REDIS_URL, REDIS_TOKEN, CRON_SECRET | Existing rate limits, authenticated scheduler |
| COMMUNICATION_PILOT_IDS | Comma-separated exact owner UUIDs, no wildcard |
| COMMUNICATION_WALLET_ENABLED | Schema and wallet access, worker and financial callback processing |
| COMMUNICATION_PRICING_ENABLED | Verified quoting |
| COMMUNICATION_BILLING_ENABLED, WHATSAPP_BILLING_ENABLED | Both required for new reservations |
| COMMUNICATION_TOPUPS_ENABLED, COMMUNICATION_LIVE_PAYMENTS_ENABLED | Funding also requires enabled delivery and an available approved template and rate. Production shortcode requires both payment flags |
| COMMUNICATION_MIN_KES, COMMUNICATION_MAX_KES | Whole KES limits default to 100 and 5,000 |
| COMMUNICATION_REVIEW_HOURS | Deadline from scheduled or immediate dispatch, default 48, range 1–720 |
| COMMUNICATION_SPONSORSHIP_ENABLED | Approved organization allocations |
| COMMUNICATION_AUTOMATION_ENABLED | Officer-scheduled campaigns within 24 hours only |
| WHATSAPP_LIVE_SENDS, WHATSAPP_TEMPLATE_SENDS_ENABLED | Existing provider gate and explicit template gate |
| COMMUNICATION_APPROVED_SENDER_ID | Independently reviewed sender binding, must equal configured phone ID. Never approve a demo sender for customer billing |
| WHATSAPP_INBOUND_ENABLED | Restricted inbound metadata and opt-out handling |
| WHATSAPP_PHONE_ID, WHATSAPP_BUSINESS_ID, WHATSAPP_GRAPH_VERSION | Verified production sender, business account and supported version |
| WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN | Secret-managed API access, signature validation and callback challenge |
| MPESA_ENV, MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_BASE_URL, MPESA_CALLBACK_TOKEN, MPESA_DURABLE_ACK | Existing Daraja environment, checkout and durable callback configuration. Existing production credential prerequisites remain in lib/env.ts |

All new spending gates require explicit true and identified pilot owners. Absent values leave the feature off. There is no cash migration path for SMS. COMMUNICATION_SMS_MIGRATION_ENABLED and personal wallet activation are intentionally unsupported. No credentials alone can start billing.

## Gates

1. Review 230 against the deployed schema and current main. Confirm verified backup, point-in-time recovery and isolated restore. Test the entire migration chain and least-privilege grants. Obtain explicit owner approval before any production DDL. Stop if the database role cannot use the private schema or an untrusted role can use it.
2. Deploy only in isolation. Keep payments and sends off. Check pricing simulation, month boundaries, membership revocation, tenant separation and dry quotes. Test with synthetic balances and isolated credentials. Never point a preview at customer data. Verify application usage of the existing scheduled cron endpoint.
3. Rotate all previously shared credentials in secure configuration. Confirm Meta business ownership, approved templates, sender, permissions, delegated access and signed webhook subscription. Verify Daraja callback token and query correlation on the sandbox. Use a separate synthetic database for test messages. Check shortcode limits, tax, retention and invoicing with finance and legal.
4. After explicit authorization, pilot only approved group and organization IDs with budgets. Use manual daily reconciliation. Observe error and duplicate counts, outbox backlog, held funds, unknown attempts, margin, opt-outs and provider quality. Scale only after separate owner sign-off and resolution of the tracker’s launch blockers.

## Rollback

Disable live sends, scheduled campaigns, new top-ups and new reservations first. Leave the wallet schema, callback validation, worker and authenticated replay available for in-flight work. Pending unsent jobs cancel on disabled preflight. Keep sponsor and payment evidence. Do not remove provider credentials until outstanding callbacks are reconciled. Roll application traffic to a compatible revision with settlement support after the queue drains. A rollback to a revision without the new callback branch requires a separate compatible callback receiver. Never drop tables, clear balances, delete ledger rows, restore over newer receipts or reissue prompts as a rollback step.
