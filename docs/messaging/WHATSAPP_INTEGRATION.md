# WhatsApp integration audit and rollout

Audit date 2026-12-11. Application repository `EzzahComm/kitabuyetu`, baseline `2008fd04185d8623b4e179619862d594e65f0222`. The similarly named UI repository contains the marketing site. The connected Vercel project is `kitabuyetu`. The connected Supabase PostgreSQL 17 project is `kitabuyetu` in eu-central-1. Production inspection was limited to read-only catalog queries for tables, columns and policies.

## Review outcome on 12 December 2026

[Meta approved the messaging request](https://developers.facebook.com/apps/1694575645554961/app-review/submissions/feedback/?submission_id=1694590945553431) for Kitabu Yetu. The submission demonstrated an authorized secretary replying to a member and checking delivery status. Meta listed no corrective actions. Keep the integration scoped to `whatsapp_business_messaging`. Treat management of customer-owned accounts as a separate future review.

For manual replies, sign in as an authorized officer, open Engage → WhatsApp, choose an active group member and compose a reply. Check the sending mode before submitting. Use **Refresh status** in the log to check delivery. A dry run only records the draft. An accepted send does not confirm delivery.

API clients must send `memberId`, `body` and the displayed `mode` (`dry_run` or `live`) to `POST /api/v1/whatsapp/messages`. Direct phone input is no longer accepted. The log and detail routes use the same secretary-level authorization as sending. Deploy the UI and routes together and refresh old clients.

Keep live dispatch disabled until sender credentials, explicit consent, reply window checks, prepaid authorization, status reconciliation and a separate automated notification policy are in place. App review did not test live delivery or billing.

## Capability matrix and implementation order

Effort is an estimate in engineer-days and excludes provider onboarding or internal approvals.

| Priority | Capability and repository evidence | Decision, risk and next work | Effort |
| --- | --- | --- | --- |
| P0 | `app/api/v1/webhooks/whatsapp/route.ts`, `lib/services/whatsapp.service.ts`, `whatsapp_messages`, migrations 039, 096 and 122 | The old inbound path picked the first phone match across groups via the admin pool and tried to write an empty `to_phone` despite the table constraint. This increment pauses inbound writes. Add explicit provider-account and conversation bindings before enabling an inbox. Group-scoped RLS exists on history. Apply officer/member-specific read rules before storing sensitive inbox content. | 4–7 |
| P0 | `lib/integrations/whatsapp-client.ts` plus existing seconds-to-minutes job infrastructure in `lib/jobs/`, `job_queue`, `app/api/v1/workers/cron/route.ts`, `vercel.json` | The legacy adapter uses a single global sender and free-form text. Manual sending calls Meta inside a DB transaction, and a callback can beat local persistence. Add an auditable outbound intent, a worker claim, provider correlation and an unmatched-event retry queue. A lost response has an uncertain provider outcome and needs reconciliation. | 5–9 |
| P0 | `lib/services/messaging-billing.ts`, `billing_accounts`, `organization_billing_accounts`, `sms_usage_logs`, `sms_credit_ledger` | Reuse payer resolution, reservation and idempotency patterns. Current SQL is SKU-specific and holds SMS-credit and allowance balances. Inventory historical credit units, top-up contracts and liability mapping before a shared KES wallet migration. Test concurrent SMS and WhatsApp spending against the same applicable paid funds. | 7–12 |
| P1 | `lib/services/billing.service.ts`, `lib/services/organization-plan.service.ts`, `lib/auth/subscription-gate.ts`, `subscriptions`, `organization_subscriptions` | Reuse entitlements and payer hierarchy. Existing SMS allowances remain tied to their subscription rules. Resolve commercial overrides at authorization and retain an immutable snapshot. | 4–7 |
| P1 | `lib/services/notifications.service.ts`, `lib/notifications/`, `docs/messaging/UNIFIED_MESSAGING_ARCHITECTURE.md`, `members.notify_whatsapp` | Reuse `notifyMember`, event emitters, fallback and existing in-app/SMS/email paths. The WhatsApp preference defaults to true and is insufficient evidence of explicit opt-in. Store purpose-scoped opt-in and withdrawal evidence. Use approved utility templates and sanitized variables. | 5–8 |
| P1 | `lib/services/accounting.service.ts`, `lib/services/organization-accounting.service.ts`, `journal_entries`, `organization_journal_entries` | Keep communication credit funding as a platform liability. Avoid posting platform revenue into group and organization financial records. Confirm platform GL accounts, tax handling and settlement reconciliation before enabling monetary effects. | 4–7 |
| P2 | `lib/services/sms.service.ts`, `lib/sms/trigger-engine.ts`, SMS campaign and scheduling migrations | Reuse audience selection, scheduler and throttling after verifying consent, category, scope and approval. Reserve against a quoted campaign budget and price snapshot before dispatch. | 5–8 |
| P2 | `lib/services/mpesa-stk.service.ts`, `lib/services/mpesa-callbacks.service.ts`, `lib/auth/`, `group_members` | Reuse identity checks and existing STK and callback orchestration. Require a verified, expiring session with explicit membership selection and payment confirmation. A WhatsApp sender number alone provides no authorization. | 6–10 |
| P2 | `app/(dashboard)/whatsapp/page.tsx`, existing billing pages, group and enterprise dashboards | Reuse dashboard components and permission checks. Add template and campaign views after dispatch, usage and billing contracts stabilize. Add read-only platform projections, invoicing exports and reconciliation views. | 7–12 |
| P3 | `lib/db/index.ts`, `feature_flags`, organization permissions and white-label entitlements | Introduce per-scope sender bindings and server-side secret handles. Pilot organization-managed and white-label models after account approval, audit and isolation tests. | 6–10 |

## Official Meta findings

- The Graph API changelog lists v27.0, released November 4, 2026, and supported versions v21.0 through v27.0 as of this audit. It records the v20.0 retirement as September 24, 2026. App configuration now requires an explicit version. Pin and certify the actual request and webhook versions in staging. [Graph API changelog](https://developers.facebook.com/docs/graph-api/changelog/)
- Send via `POST /{phone-number-id}/messages`. The 24-hour customer service window opens or resets when a user messages the business. Outside that window use approved templates in the appropriate category and locale. Validate recipient opt-in and restrictions before sending. [Meta message documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages/)
- Effective July 1, 2025, Meta charges per applicable business-to-user message. Kenya (+254) is in **Rest of Africa**. Meta documents market/category tiers for utility and authentication, and October 1, 2026 changes to service and in-window utility pricing. A 24-hour service window alone establishes no free status for utility. The free entry-point window and account-specific service policies can affect cost. [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing/)
- On December 11, 2026, Meta's public USD calculator for Rest of Africa returned per-message list rates of USD 0.0040 utility, USD 0.0040 authentication, USD 0.0225 marketing and USD 0.0040 service where billable. The first published utility volume break begins at 100,001 and the first authentication break at 300,001; each next tier starts at USD 0.0038. These public rates match the brief's input assumptions. The scenario uses the budgeting FX rate of KES 130/USD and excludes tiers. Verify the account's invoiced currency, effective date, eligibility, FX and other costs before activating billing. [WhatsApp Business pricing calculator](https://business.whatsapp.com/products/platform-pricing)
- Use `pricing.type` and `pricing.category` together for future settlement and retain the relevant policy and subtype. A sent acknowledgement or read receipt by itself establishes no charge. Retain unknown or conflicting classifications for reconciliation. [Meta status payload reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status/)
- Production gates include the applicable effective-dated rate card and currency in Billing Hub, service-pricing policy, phone registration, business verification, messaging limits, approved templates, payment method, and the approved `whatsapp_business_messaging` permission for the reviewed workflow. Confirm app review, Embedded Signup and Tech Provider eligibility for client-owned accounts. Obtain account-specific confirmation of permitted platform-branded use, financial message content, media and Flow use before dispatch. Account access and commercial terms were unavailable for inspection. [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/) · [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)

## Implemented configuration and API

`GET /api/v1/webhooks/whatsapp` returns the exact Meta challenge for subscribe mode and the configured verification token. `POST` requires `WHATSAPP_APP_SECRET`, `WHATSAPP_BUSINESS_ID` and `WHATSAPP_PHONE_ID`. It validates the HMAC over the request bytes before parsing. It processes message status events for the configured WABA and sender, with a unique stored outbound provider ID and matching recipient. Unrecognized statuses and unmatched callbacks are acknowledged. Invalid signatures return 401, invalid envelopes return 400, and missing setup or persistence failure returns 503. Duplicate callbacks preserve existing timestamps, and late sent/failed callbacks cannot downgrade delivered/read messages.

The legacy outbound adapter defaults to dry run. Its explicit `WHATSAPP_LIVE_SENDS` setting requires the WABA, phone ID, app secret, verification token, server-side access token and explicit Graph API version. Keep the flag false during staging validation and until authorized rollout. The legacy manual composer and notification integration remain free-text paths. Both require verified window and consent enforcement before live use. Inbound callbacks are acknowledged without storing chat content in this increment. Historical message rows remain available under existing access rules.

The simulator in `lib/messaging/whatsapp-cost-simulation.ts` accepts a versioned price book and counts by category and outcome. It uses integer KES cents for tariffs, thousandths of a shilling for costs, and basis points for percentage rules. It supports fixed tariffs, fixed and percentage markups, and target margins, applying a landed-cost floor. The development inputs are KES 1.00 utility/authentication/billable service and KES 4.50 marketing. Provider-free, incoming and confirmed nonbillable failures produce zero revenue and cost. The proposed KES 100 communication top-up remains a commercial assumption. Prices exclude tax. There is no wallet or dashboard integration for the simulator.

| Model output | Monthly | Annual |
| --- | ---: | ---: |
| Billable messages | 135,000 | 1,620,000 |
| Client revenue | KES 187,500 | KES 2,250,000 |
| Indicative provider expenditure | KES 106,275 | KES 1,275,300 |
| Gross profit before other costs | KES 81,225 | KES 974,700 |
| Gross margin | 43.32% | 43.32% |

## Next transaction model

```mermaid
flowchart LR
  A[Financial event commits with an outbox intent] --> B[Worker checks consent, tenant, template and payer]
  B --> C[Snapshot price and reserve funds atomically]
  C --> D[Submit through authorized sender]
  D --> E[Record provider result and correlate signed callback]
  E --> F[Settle once, release or reconcile]
```

- Add scoped sender bindings and immutable message intents before activating deliveries. Include tenant, account, recipient, template version, idempotency key and pricing version. Unique keys should cover provider identity and logical event/recipient/channel; restrict changes to delivery and billing fields to server roles.
- Use separate versioned provider rates, FX snapshots and pricing rules. Select one tariff with precedence enterprise contract, organization override, subscription, volume tier, then platform default. Verify pricing currency and dates, and allow below-cost exceptions only through an approved and audited rule.
- Authorize a payer and reserve under a row lock; settle with a unique ledger reference on verified billable delivery. Release verified free or nonbillable final failures. Keep unknown outcomes reserved for bounded reconciliation. Balance changes and ledger writes must commit together.
- Accounting proposal: debit cash and credit communication liability when funds clear. Debit the liability and credit earned revenue on settlement. Record provider expense against provider payable, and debit liability and credit cash for approved unused-funds refunds. Map these entries to approved platform accounts and applicable taxes.
- Reuse the existing M-Pesa reference and verified callback machinery for top-ups. Reconcile parallel callbacks and funding reversals before activation. Avoid converting balances or legacy invoices until a replay on representative staging fixtures has passed.
- Treat private message content, opt-in evidence, and proof of membership as personal data. Establish retention periods and subject-access handling. Store redacted operational telemetry and isolate support access. Review provider account transfers, forwarded messages, phone reassignment, multiple memberships, replay and cross-tenant callback handling.

## Staging, rollout and recovery

Use an approved non-production Meta app/WABA, PostgreSQL staging data and synthetic recipients. Verify subscription handshake, invalid signature rejection, mismatched Meta account handling and valid status writes with the correct sender and recipient. Run tenant-role and concurrent financial integration tests before widening scope. Monitor 401s, 503s, unmatched callback IDs and dispatch uncertainty. A spike in 503s warrants a check of app credentials and persistence health. Signed callbacks can be replayed from an approved provider or staging fixture.

The current increment introduces no migration. To pause, keep `WHATSAPP_LIVE_SENDS=false`. If the release needs to be reverted, preserve the inbound routing safeguard. Restoring the previous handler would reopen its cross-group lookup risk. When sender accounts rotate, reconcile outstanding legacy deliveries under the original account before switching; legacy rows lack a per-message sender binding.

| Track | Status |
| --- | --- |
| Phase 0 audit | Repository, Vercel project and Supabase catalog verified. Account-specific Meta pricing and onboarding remain pending. |
| Phase 1 infrastructure | Signed status callbacks and default-off legacy sending implemented. Durable outbox, account registry, templates, consent and verified inbound routing remain open. |
| Phase 2 billing | Isolated simulation implemented. Production rate books, wallet integration, settlement, accounting and reconciliation remain open. |
| Phases 3–7 | Transactional WhatsApp templates, campaigns, member self-service, M-Pesa initiation, enterprise onboarding, and optimization remain pending. |
| Production controls | Approval required for production deployment, migrations, billing activation, live messages or templates, phone registration and live M-Pesa transactions. |

## Validation record

- Repository type check and production-mode Next.js build passed locally. A production-mode HTTP smoke test with synthetic configuration passed the verify challenge, unsigned request rejection and signed request acceptance.
- Repository lint completed with 30 warnings in untouched files and zero errors.
- Full unit suite passed 1,239 tests across 125 suites, including 11 new WhatsApp tests. Ten tests are marked TODO.
- Embedded PostgreSQL exercised the delivery-update SQL against the existing WhatsApp table migration. Recipient and direction mismatches, duplicate historical IDs, duplicate delivery, and out-of-order statuses were covered.
- Meta HTTP delivery, live credentials, tenant-role integration and financial operations require staging fixtures and account access. Production validation was limited to read-only catalog inspection.

### Meta test sender callback setup

1. Use a staging HTTPS callback ending in `/api/v1/webhooks/whatsapp`. Set `WHATSAPP_BUSINESS_ID=27367207272904019` and `WHATSAPP_PHONE_ID=1194888107033399` for the supplied Meta test sender. Meta's status payload uses the Messaging account ID as `entry.id`.
2. Set `WHATSAPP_APP_SECRET` to the Meta App Secret and generate a separate `WHATSAPP_VERIFY_TOKEN` in the staging secret store. Keep `WHATSAPP_LIVE_SENDS=false`.
3. In the Meta App Dashboard, go to **WhatsApp → Configuration**, or **Use cases → Customize → Configuration** for the WhatsApp use case. Set the callback URL and the matching verify token, then subscribe to `messages` with `whatsapp_business_messaging` permission. Apply this to the test account only.
4. Use Meta's test callback to verify receipt. The route accepts bodies up to 3 MB. Meta may retry failed callbacks for up to seven days, so use event timestamps and retain the furthest status. Confirm a delivery update against a staged outbound row that already contains the provider message ID and recipient.
5. The template sent directly through Graph API returned `accepted` and bypassed Kitabu Yetu's outbound table. Its message ID has no corresponding row in this app. Use Meta's test logs or the recipient to confirm that send. For full app verification, use a staged outbound fixture and check that a delivery callback updates it.

The current route correlates individual Kenyan phone recipients. Username-only business-scoped IDs, group participant statuses and `played` voice receipts need separate identity and status support before they can update records.

[Meta webhook overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/) · [Meta status payload reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status/)
