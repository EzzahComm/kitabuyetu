# Kitabu Yetu consolidation prompt · 16 December 2026

Continue on `integration/2026-12-16-workspace-consolidation` in EzzahComm/kitabuyetu, the canonical application. Use the current head of [PR #328](https://github.com/EzzahComm/kitabuyetu/pull/328). Verify its checks and canonical Vercel preview for each new commit. The starting production baseline was `71aa8d7d`, the Bookkeeper baseline was `4cd644c5`, and kitabuyetu-studio was at `43d83d89`. Keep hosted staging paused. Test migrations only against isolated PostgreSQL. Preserve all production approval requirements and cashless settlement restrictions.

## Release reconciliation · 20 December 2026

The production ledger already includes member dues at version `20261217020705`. Its SQL matches the release branch exactly. Preserve that version and all Enterprise migrations through `20261220090000`. The two historical labels 238 have distinct timestamps. Do not reapply or rename them. Labels 245–248 are reserved for the separate payments pilot. Apply only the missing migrations in timestamp order after preflight.

- `20261220140030_249_club_service.sql`
- `20261220140100_250_enterprise_sites.sql`
- `20261220140200_251_group_websites.sql`
- `20261220140300_252_platform_knowledge_hub.sql`
- `20261220140400_253_subscription_sms_expiry.sql`
- `20261220140500_254_finance_reviews.sql`

The milestones below describe earlier branch states. This mapping supersedes the old migration numbers. Keep Hub collection, finance execution, and live pilot enrolment disabled. The owner confirmed recorded expiry dates apply with no exceptions. The previous hosted staging ledger stops at 141 and is unsuitable for a release rehearsal without a separate rebuild.

## Completed implementation

- Consolidated PRs #322–327, M-Pesa reversal reconciliation, cashless Bookkeeper, executive analytics tests, careers availability, and calendar dates for loans, contributions, invoices and subscriptions.
- Restored journals and reconciled posted Bookkeeper reports across month-end, excluding drafts, voids and sandbox records.
- Bound subscription activation to completed M-Pesa payments and their recorded billing cycle. Kept monthly revenue normalized. Same-plan paid renewals carry forward unexpired coverage and retain the original anniversary through short months. Late payments restart on the Nairobi payment day. Plan changes take effect immediately.
- Used explicit expiry or Nairobi midnight on the renewal date. Active plans receive configured grace (default seven days). Trials end at expiry. Undated grants retain existing access. Applied these boundaries to product access, billing reads and reporting. Migration 243 also excludes expired allowances from SMS reservations.
- Rounded invoice lines with PostgreSQL decimal arithmetic before summing. Outstanding invoices become overdue the day after the Nairobi due date. Failed reminder delivery leaves the escalation level unchanged.

## Acceptance evidence · 16 December 2026

- Canonical [preview](https://kitabuyetu-g9tt6golt-ezzahcomm-kitabu-yetu.vercel.app) at `176392e1` served the login page and liveness endpoint with HTTP 200. Billing entitlements returned HTTP 401 without authentication. Both branch database settings point at loopback for visual verification. Authenticated preview acceptance remains blocked. Keep production data and credentials out of preview.
- Use existing production records for read-only M-Pesa verification. Keep hosted staging paused. No live payment, callback replay or financial mutation is part of this check.

### Production reconciliation milestone

Read-only checks found ten active groups whose only active plan falls beyond grace under the candidate rules. Review payment evidence and approved extensions for each before rollout. Do not extend or revoke access automatically on the basis of this audit.

Of 63 STK audit records, 40 successful checkouts matched requested and paid amounts, 21 failed checkouts matched failed payments, and two lacked the expected body and had processing errors. Ten of the 40 successes had a completed payment without a receipt and a pending transaction. Two of those receipts appeared on contributions. Check the existing domain records before any correction to avoid duplicate posting. One of 12 paid subscription callbacks had no subscription linked by payment ID. Of 37 C2B confirmations, 28 matched payments, five matched resolved routing records, one receipt remained unmatched, and three lacked the standard fields. No invoice rows were available for production comparison. Historical records do not verify callback delivery to the candidate.

### Authenticated local acceptance milestone

The isolated PostgreSQL runs passed 70 focused tests in UTC and 70 in Nairobi under app_tenant. The new authenticated financial workflow test uses the login handler and proxy for a verified test treasurer. It checks unpaid billing visibility, HTTP 402 on journals, access after fixture provisioning, and matching journal, trial balance, profit and loss, balance sheet, cash flow and equity results. Redis and the external rate limiter are stubbed. Subscription activation, duplicate callbacks and replay handling run separately against fixtures. No live STK prompt was issued. Hosted authenticated acceptance remains open.

### Receipt review · 16 December 2026

All ten STK gaps had completed STK Query recovery records. The read-only [STK report](../scripts/ops/reconcile-stk-receipts.sql) separated the following cases.

- Seven contributions totaling KES 2,500 have a single matching posted journal and lack a payment link. Verify ownership and the independent STK Query evidence before approving any metadata repair. Do not replay or post them again.
- Two checkouts totaling KES 150 each matched two contribution rows for the same member, group and amount. Each pair has two distinct, balanced, posted non-test journals. Hold both for finance review against the evidence below and any prior corrections. Do not apply the old payment-link backfill to these cases.
- One KES 5 campaign payment has no matching donation by receipt or campaign and amount. Check the provider settlement and campaign history before deciding its disposition.

The [C2B report](../scripts/ops/reconcile-c2b-receipts.sql) matched 28 payments and five resolved routing records. The remaining receipt has a test marker and no shortcode match among the other callbacks. Confirm its origin before closing. Three C2B records and two STK records lacked standard fields. Routing resolution alone does not establish settlement. No production data was changed.

### Subscription evidence · 16 December 2026

The [coverage report](../scripts/ops/reconcile-subscription-coverage.sql) matched all ten past-grace plans to completed monthly STK payments at their recorded rates. Nine Kitabu Yetu groups and one Chama Reminder group have no later completed subscription checkout for the product. The later unclassified receipts reviewed belonged to contributions or a campaign. One renewal date differed by one day under Nairobi calendar rules. Correcting that difference would not change the cutoff outcome.

The unactivated September payment was KES 1 against the then-current KES 150 Kitabu Yetu Starter rate. It does not cover a monthly cycle. Do not activate a plan on that evidence. Review the small payment separately.

Run the three reports as read-only SQL in a restricted finance session. Case prefixes identify the source records for review. Check for a unique match before relying on any prefix. Keep identifying information out of source control. Check provider status evidence, off-platform renewals and approved extensions before changing access. No extension, revocation or correction was applied.

### Alternative evidence and proposed disposition

The provider statement was unavailable. All ten STK gaps had a successful stored callback followed by a separate, successful STK Query result (code 0). The ten requests matched on checkout, merchant, group, amount and transaction. The stored results establish the application's payment history. They do not establish final bank settlement.

- KES 50 and KES 100 were each credited twice. In each case one checkout and receipt mapped to two completed contributions for the same group, member, date and amount. The two journal references matched the checkout and receipt respectively. Both posted identical debits to 1001 and credits to 4001. No linked reversal, extra referenced posting or subsequent debit to 4001 was found. The receipt entry came first in only one case.
- Subject to finance approval and a fresh check for offsets, retain one receipt-backed contribution per payment. Reconcile the checkout, payment and receipt references. Reverse the redundant recovery entry and its contribution effect exactly once through the approved accounting process. Verify a KES 150 reduction in each affected account balance in aggregate and in the relevant members’ contribution totals. Do not refund the payer, delete history or repeat collection.
- The seven single postings need metadata reconciliation only. The KES 5 campaign checkout has successful payment evidence and a campaign ID but no matching donation or journal by either reference. Review campaign attribution separately before allocating once.
- Three C2B payloads were empty. Two malformed STK payloads lacked payment identifiers. Keep those as operational exceptions. Do not create financial entries from them.

CI uses the PostgreSQL 17 Alpine Docker Official Image on ECR Public after Docker Hub rate-limited the GitHub runner before checkout. Hosted staging remains paused.

### Correction approval milestone · 16 December 2026 UTC

[FIN-20261216-01](finance/approvals/FIN-20261216-01.md) records two pending decisions for the duplicate postings and missing links. The fresh check confirmed nine cases in three groups. Case fingerprints bind each request to the reviewed records. Use the [review procedure](finance/correction-procedure.md) for similar cases with fresh approvals. No production correction is authorized by the template.

### Correction rehearsal milestone

The rollback-only [rehearsal](../__tests__/integration/finance-correction-rehearsal.test.ts) verified both proposed batches with synthetic records, including per-member totals, account balances, audit events, rejection of repeat execution and preservation of original postings. All 74 focused tests passed in UTC and again in Nairobi with tenant routing enabled. The rehearsal uses the admin connection inside a disposable PostgreSQL transaction. No production records changed.

Use the [blank request](finance/approvals/TEMPLATE.md) for future cases. FIN-20261216-01 remains pending for both batches. Collect finance decisions, group officer evidence and production authorization before any live correction. Recheck each fingerprint and all mutable conditions. Do not use the rehearsal as an execution script.

### Dependency advisory review

Updated the development email preview dependencies engine.io, socket.io-adapter and ws within their existing version ranges. The full npm lockfile audit went from five high and 54 moderate findings to zero high and 54 moderate. The production audit reported five moderate findings in the ExcelJS archive dependency chain, all tracing to [the glob advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). npm reported no automatic fix for that chain. The GitHub token lacked access to the repository Dependabot alert inventory.

### Release checks and pricing milestone · 16 December 2026 UTC

Combined CI, tenant isolation and CodeQL passed at `f83d44b5`. The [canonical preview](https://kitabuyetu-ow3avj5wg-ezzahcomm-kitabu-yetu.vercel.app) returned 200 for login and health and 401 for anonymous entitlement access. Authenticated preview acceptance still needs an isolated fixture database. Supabase listed release staging as active during the check. Confirm its intended state with operations before use.

The read-only production migration ledger ended at 237. Recheck 238–244 immediately before any rollout. The expiry review found nine Kitabu Yetu groups and one Chama Reminder group past grace with no other current plan for that product. All active plans had a boundary. Storage metadata covered four buckets and 25 objects totalling 1,815,681 bytes. Recovery still requires a verified restore of the database and object bytes.

Billing Admin now copies standard group and Enterprise subscription rates and website service units into editable quotation lines. Enter the agreed rate for negotiated plans and the registrar cost for domains. For hosting and subscriptions, quantity represents months. The mixed-quotation form check exercised six lines, three months of hosting, a decimal registrar fee and the outgoing request with a simulated email queue.

All 34 focused tests passed in UTC and Nairobi with PostgreSQL 17.12 and app_tenant. They include the signed-in treasurer workflow, subscription payment gating, quotation delivery, Enterprise domain isolation, Hub controls and group website permissions. The reminder fixture checked a KES 374.75 outstanding balance, a failed delivery, one successful retry and suppression after settlement. Email delivery and payment data were simulated.

Group website checks cover editor, analyst and administrator role transitions, stale saves, revocation and unpublishing. The manager hides cached content on access errors and keeps group saves out of the Enterprise editor cache. The House of Arts name search found one candidate active group. Its linked records had no matching website quotation or fully paid website invoice. Require independent ownership or purchase evidence before mapping it.

For [Subira #276](https://github.com/EzzahComm/kitabuyetu/issues/276), the dedicated project's latest production attempt used main at `71aa8d7d` and failed. The static export source exists at `sites/subira` on `subira/onboarding` at `a0b37720`. Vercel currently assigns the public hostname to the Kitabu Yetu project and the Enterprise domain registry has a current verification. Confirm the intended use of that address before changing production routing.

The Hub has an [offline batch check](platform/knowledge-opportunities-hub.md#offline-batch-check). Collection and public serving remain gated on source permissions, quotas and approval.

### Migration runner and release checks

The offline migration preflight passed all 11 tests. The migration runner now keeps wrapped SQL and its ledger row in the same transaction. On disposable PostgreSQL 17, forcing the ledger insert to fail rolled back the wrapped DDL.

The Quality Gate at `b2cb21d3` stopped on formatting in the migration transaction test. After formatting, the repository-wide Prettier, brand and type checks passed locally, along with all 1,356 unit tests. The isolated PostgreSQL run applied 264 migration files and passed 36 focused financial tests in UTC and again in Nairobi with `app_tenant`. This covers the signed-in treasurer flow, payment gating, subscription locks, financial reports, dues and rollback-only correction rehearsal. Hosted authenticated acceptance remains open.

### Approval Centre · phase 1

Migration 244 adds a restricted review history and delivery records. The disabled-by-default backoffice API binds separate FIN-20261216-01 batches to their proposals, evidence fingerprints and assigned preparer and reviewer. Both finance decisions and production permissions remain pending. No settlement or execution endpoint exists. Include 244 in the offline preflight and recheck hosted history before any rollout.

### Approval Centre · phase 2

The admin page at `/admin/approvals` shows assigned batches, balance impact, fingerprints, confirmation and review history. Isolated PostgreSQL route tests covered access, conflicting decisions, retries, changes of assignment and immutable history. These tests used synthetic officers. Verify real officer authority separately. Keep both pilot flags off on hosted environments.

### Approval Centre · phase 3

The opt-in [Node-RED relay](finance/approval-centre.md) sends signed, minimal notices with delivery receipts. One reminder is due after 24 hours and escalation after 48 hours. The local Node-RED 4.1.20 flow rejected a modified envelope and forwarded a repeated valid notice once to a mock destination.

### Approval Centre · phase 4

The Zapier Catch Hook adapter and Code step format pilot notices only. No live Zap, hosted worker, recipient, secret or database change was configured. Verify the restricted destination, separate signed evidence, officer assignments and deployment approval before activation. Neither batch has a live decision.

### Release branch reconciliation and local pilot acceptance

Integrated GitHub main at `3b74d582` on the release branch. Keep the invoice-aware M-Pesa reversal checks, subscription expiry checks, messaging personalization and service-level calendar tests together. No production deployment was performed. PR #328 was open for review with auto-merge off.

All 1,395 unit tests, 11 offline migration tests and 74 focused Nairobi integration tests with tenant routing passed locally. In Chromium, two synthetic signed backoffice sessions submitted batch A at desktop width and reviewed it at mobile width. Batch B remained independent. This exercised the local UI, proxy and database. It does not supply live approval or verify hosted sign-in.

## Next P0 work

1. Complete authenticated financial acceptance on the canonical preview. Verify locked access, payment, cycle and amount, renewal, grace expiry, partial settlement and overdue reminders. Check Bookkeeper reports. Review the proposed corrections above against provider evidence and existing postings. Use existing configuration for read-only verification. Keep live settlement and replays out of acceptance.
2. Maintain passing combined CI and CodeQL. Refresh the migration ledger and reconcile any unrecorded renewals or approved extensions for the ten groups before enforcing expiry. Obtain existing approvals before any production action.
3. Complete hosted recovery and Storage verification and review outstanding dependency advisories.

## P1 work

Confirm negotiated commercial terms and exercise Enterprise and purchased-group website access in an authorised pilot. Complete House of Arts ownership mapping, resolve [Subira deployment configuration](https://github.com/EzzahComm/kitabuyetu/issues/276), and continue the Knowledge & Opportunities Hub.

Update this prompt after every implementation milestone.

## Local stabilization on main 2801f620

See the [working readiness register](production-readiness-register.md) for the pending club migration version change, clean replay, role checks and immediate subscription revocation tests. These results cover a local integration branch. Hosted acceptance, ledger verification and production authorization remain open.
