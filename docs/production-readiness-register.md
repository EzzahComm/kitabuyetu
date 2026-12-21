# Production readiness working register

Local checks only. The approved consolidated register and sequence have yet to be located. Reconcile these observations with their original IDs before release.

## Repository stabilization

Base 2801f620. The separate enterprise pilot worktree has local changes and remains untouched.

- #333 1e622918 produces the identical merge tree 7cbbcfd8. All 11 paths pass Prettier. Five onboarding Node tests and 24 Jest tests across mpesa-status-route, mpesa-unrouted and mpesa-bill-ref pass. No replay required.
- #328 99ab3f42 and #341 64406981 each merge cleanly with main in isolation. Together they conflict in billing entitlements, topbar, subscription gate, billing, campaign plans and feature flags. Use #328 as a local integration base for its payment verification, Nairobi calendar and SMS function. Extract independent fixes from #341. Reconcile explicit expiry, renewal, grace and undated grants before rollout.
- Keep #336 fe41eab9 (27 updates), #337 41361d7f (ESLint), #338 76148ba5 (TypeScript) and #339 efd34910 (jest-dom) separate pending lockfile and compatibility tests. No dependency updates in this batch.

No deployment or hosted database changes. PRs remain open.

## Migration version collision

Local merge 6836318e exposed two migrations at 20261220140000. The new checkout test failed on that duplicate. Kept main's enterprise outreach version and moved only the pending club SQL to 20261220140030 with identical content. Confirm the target ledger before using this mapping anywhere hosted.

All 12 offline preflight tests pass. All 277 SQL files replayed in order on an empty local PostgreSQL database after role bootstrap. An earlier replay with an existing app_tenant role stopped at historical migration 133 on a missing outbox policy. The clean replay follows CI role creation order. A hosted upgrade still requires separate ledger and policy checks.

The existing CI migration job now runs the 12 offline checks. Before entitlement changes, 67 tests passed across ten PostgreSQL suites including payment gating, dues, journals and financial reconciliation. All 31 restricted-role tests passed across six suites with app_tenant confirmed NOSUPERUSER and NOBYPASSRLS. Jest reported delayed shutdown.

## Paid access after revocation

Adapted #341's live lookup to #328's subscription window. The existing route policy, group filter, core product requirement, support exemptions and billing recovery paths remain in place. No additional billing model or stored status changes.

Before the fix, the warmed gate returned 200 in both expiry and renewal-date regression cases where 402 was expected. Afterward, all 68 tests in the same ten integration suites passed, including immediate restoration. All 31 app_tenant tests passed again. The 53 focused M-Pesa and route tests, scoped ESLint, Prettier and whitespace checks passed.

Each protected request now reads subscription state. Measure database load before rollout. Validate dated grants, grace, exceptions and the ten groups flagged in WORKSPACE_CONSOLIDATION.md against authorized records before enforcement. Separate the remaining outbound-payment UI changes in #341 from its alternate subscription predicate. Keep finance execution disabled.

Full Jest unit run passed 1,433 tests in 160 suites. TypeScript passed. Another 31 tests passed with tenant routing and TZ=Africa/Nairobi across authenticated-financial-workflow, finance-correction-rehearsal, financial-calendar-dates, mpesa-reconcile-stk-query, enterprise-domains and group-websites. The integration processes exited after the delayed shutdown warnings.

## Remaining release evidence

Match the approved register, pending inventory and dependency order. Verify combined CI and CodeQL, canonical preview financial acceptance, recovery and Storage, provider evidence for proposed corrections, commercial terms and pilot ownership. Local synthetic data does not establish any of those outcomes.

## Main reconciliation at 37fabbcd

This supersedes the earlier #341 conflict inventory. GitHub merged #341 into main. Reused its Send Money review, separate collection flow, member pagination and scoped M-Pesa access checks. Reconciled seven local conflicts with #328, including the overlapping subscription regression test. Kept the purchased website permission check and the working notifications link.

Main's paid-access policy takes precedence over the older candidate. Stored grace remains available for finance review. It no longer extends product or group SMS access. The earlier of explicit expiry and the Nairobi renewal date ends access. Undated subscriptions get one cycle. The pending 253 SMS function uses the same limits. Payment activation retains verification and anniversary calculations. The offline past-grace report remains a finance triage tool, not a list of all locked accounts. Validate exceptions and legacy data before rollout.

Local evidence includes 277 migrations on fresh PostgreSQL, 12 preflight tests, 1,440 Jest unit tests, 31 restricted-role tests and TypeScript. No hosted actions. Existing-role replay, ledger reconciliation, hosted acceptance, production load and commercial exceptions remain open.

All 56 Nairobi-time integration checks passed across eight suites covering payment gating, lockout, WhatsApp approvals, tenant-scoped disbursements, concurrent and replayed STK callbacks, authenticated bookkeeping and reconciliation. Integration Jest processes reported delayed shutdown and exited.

## Settlement retry protection

A fresh key on every settlement submission could reserve funds twice after an ambiguous response. Treasury now keeps the same key and payload for unchanged retries within a mounted form. Edits to the destination or amount start another request. API success clears the attempt. The vendor form shares the key helper. The database and approval flow are unchanged. Reloading or leaving the form loses this local identity. Verify the request history before starting over after an uncertain result.

The new PostgreSQL regression repeats a mocked-provider KES 200 request and checks the same settlement ID, one KES 200 reserve increase and zero B2B calls. All 24 tenant-routed integration tests across WhatsApp payments, group websites, journals and dues passed, as did 19 focused unit tests, TypeScript and scoped lint. The WhatsApp suite overlaps the previous batch. Browser-level lost-response simulation remains open.

## Browser verification of lost settlement responses

The earlier browser simulation gap is closed for the mounted Treasury form. A dropped response initially produced no persistent warning in the dialog. The form now warns that a reservation may already exist and refreshes the settlement list. It preserves the request key across closing and reopening the dialog within the same mounted tab.

Run `node scripts/browser/settlement-retry.cjs` from the repository root with Playwright, Chromium and esbuild available. The test bundles the actual Treasury page and API client, substitutes navigation and session fixtures and intercepts all network requests. Chromium passed at 1280px and 390px. An accepted request followed by a simulated connection reset and unchanged retry produced one distinct key. A new request after success and edits to account or amount each used fresh keys. The two focused unit suites passed all 19 tests. TypeScript, scoped ESLint and formatting passed.

This verifies client behavior. The preceding PostgreSQL test separately verifies the reserve amount. The browser did not contact a bank, database or payment provider. A full page reload or tab unmount still loses the in-memory key. Check settlement history before resubmitting after navigation.

## Settlement retries across reloads and Treasury tabs

Supersedes the mounted-form limitation above when browser session storage and Web Crypto are available. Before this change, the Chromium regression showed two distinct keys for the same KES 200 request after a lost response and reload. Pending keys now survive reloads and Treasury tab changes in the same browser tab. The lookup uses a digest of group, officer, destination ID and amount. Only the digest and random request key are persisted. A successful response clears the matching attempt. Nothing submits automatically. The settlement form and its bank and settlement queries are scoped to the current officer and group.

Chromium passed at 1280px and 390px with intercepted APIs. Checks covered reload, tab changes, edits, returning to unresolved details, new requests after success, separate officers and groups, cleanup and blocked storage. All 19 focused unit tests, TypeScript, scoped ESLint and formatting passed. No database or provider changes.

Independent browser sessions and devices do not share this protection. When session storage or Web Crypto is unavailable, the form warns after an error and keeps keys in memory only. Check settlement history before retrying outside the original browser session.

## Concurrent settlement requests

Before the fix, three of four simultaneous submissions failed on the existing unique index. A changed amount using the original key incorrectly returned success. The index prevented duplicate rows. A transaction-scoped PostgreSQL advisory lock now serializes each group and key before lookup. Only matching officer, bank account, amount at stored precision and notes can replay the result. Other uses within the group raise HTTP 409. No migration or approval changes.

In fresh local PostgreSQL with app_tenant routing and mocked payment providers, all 18 WhatsApp payment and settlement integration tests passed. Four concurrent calls returned one ID, increased reserved funds once by KES 215 and produced one initiation audit record. Changed details and a different officer were rejected. Two groups independently used the same key. Six fixture settlements across two groups had zero duplicate group/key pairs. Jest reported delayed shutdown and exited. The 19 focused unit tests, TypeScript, scoped lint and formatting passed.

This covers retries that supply the same key. Independent sessions generating different keys still require settlement history review. No provider dispatch or hosted changes occurred.

## Combined release and migration history

[Draft PR #342](https://github.com/EzzahComm/kitabuyetu/pull/342) combines #328 with main 37fabbcd. The ledger snapshot supersedes the earlier club timestamp. Production recorded WhatsApp template reviews at 20261220183145, absent from Git even on the feature branch. Recovered the recorded SQL, verified the trimmed checksum and retained its schema, RLS and revocations. Moved only six unapplied migrations, unchanged, into the 20261220183200 through 20261220183700 range.

Production preflight now shows 272 applied of 278, zero gaps and zero unexpected versions. Four historical name differences remain. The outreach SQL matches, the campaign enum differs in comments, the RPC hardening file omits a revoke on an already dropped function, and the ledger backfill has a local replay guard. Do not reapply historical versions. Hosted staging has 159 versions through label 141 and remains unsuitable for acceptance. Refresh both ledgers before use.

Replayed the recorded prefix in isolated PostgreSQL, provisioned app_tenant, then applied the six pending files. All 12 offline checks, 31 restricted-role tests and 80 integration tests passed. A local logical dump restored to a separate empty database matched the recovery utility's schema fingerprint and row counts and fingerprints for all 253 application tables. This excludes hosted managed schemas, remote roles and Storage files.

Production read-only checks confirmed both FIN-20261216-01 fingerprints and zero unbalanced posted journals. The pending finance decisions, subscription exceptions, unmatched callbacks and product fulfilment review remain open. Storage metadata showed private buckets with no orphaned object rows. Actual file recovery and hosted authentication still need evidence.

## Dependency review

Pinned already-used glob 14.0.9 across the archive and test dependency trees, patched semver 6 to 6.3.2 and aligned test-exclude with minimatch 11.0.12. No runtime package or service added. PR #336 retained the vulnerable archive dependency and was not merged. An isolated install passed npm ci with lifecycle scripts disabled, both production and full npm audits with zero findings, both archive wildcard checks, the XLSX round trip and 1,442 unit tests across 162 suites. Recheck the regular installation, full build and integration jobs on the new PR head.

## Monthly contribution statement regression

CI at 7bf1c3f8 passed the quality gate, CodeQL, migration, contract and secret checks. Its first PostgreSQL pass failed the group balance test. A local run reproduced the missing statement. The fixture had moved an undated monthly subscription back two months, making it ineligible under the single-cycle rule. Set the renewed fixture's next billing date to the first day of the next Nairobi month. The original KES −2,949 assertion remains unchanged. A separate regression now checks that the lapsed plan neither sends statements nor spends SMS credits. No runtime change.

All ten statement tests passed in UTC with the standard pool and in Nairobi time under app_tenant. Scoped lint, TypeScript and formatting passed.
