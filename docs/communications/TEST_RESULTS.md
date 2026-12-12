# Release evidence • 12 December 2026

[Draft PR 302](https://github.com/EzzahComm/kitabuyetu/pull/302) incorporates main `8798e7ff`. No test used a customer balance, actual M-Pesa prompt or outbound WhatsApp request. The provider clients were mocked for integration tests. No credentials or fixture payloads are required to review this report.

## Results

| Check                         | Evidence                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration chain               | 251 SQL files in timestamp order through `20261212161805_230_prepaid_communications.sql` with repository bootstrap roles on a fresh disposable PostgreSQL 19 instance. A separate cluster replayed the branch before the upstream sequence change. Validate again against the deployed Supabase version before DDL. |
| Schema privacy                | `has_schema_privilege` returned false for USAGE by both authenticated and app_tenant. The existing separate role suite passed 27 tests across four suites.                                                                                                                                                          |
| Financial and API integration | All 16 tests in `__tests__/integration/communications.test.ts` passed on the merged schema. Also passed using the repository’s restricted tenant pool on the equivalent pre-renumbering schema. The private subledger runs on the server pool as designed.                                                          |
| Broader integration           | 621 passed, 15 skipped across 95 passing suites and two skipped, with TENANT_DATABASE_URL configured and UTC. This was a development regression run prior to the upstream merge and final two communications tests. Counts overlap the targeted suite. No totals are added across runs.                             |
| Unit                          | 126 passing suites, 1,242 passing tests and 10 existing TODOs.                                                                                                                                                                                                                                                      |
| TypeScript and format         | `npm run typecheck` passed. Prettier passed on changed TypeScript files. `git diff --check` passed.                                                                                                                                                                                                                 |
| ESLint                        | `npm run lint` returned zero errors and 30 existing warnings.                                                                                                                                                                                                                                                       |
| Next production build         | `npm run build` passed, including the group, organization and admin pages and API routes. Warnings include legacy Edge runtime and Tailwind config module type. Build validation is independent of deployment.                                                                                                      |
| Responsive smoke              | Chromium with the production build, local synthetic session and intercepted API responses. No horizontal overflow at 375, 768 and 1,440 pixels across eight scenarios. A separate PostgreSQL route test covers durable behavior.                                                                                    |

## Acceptance cases

A fixture starts with one confirmed KES 100 credit. A second confirmed KES 100 purchase brings the wallet to KES 200. Concurrent repeated confirmation authorizes one batch. After reserving 140 utility messages the available balance is KES 60. Mocked provider outcomes charge 135 and release five. Available finishes at KES 65, reserved at KES 0 and the reconciliation view has no differences. All 140 callbacks are replayed and produce the same result. Revenue is KES 135, estimated expense KES 70.20 and gross profit KES 64.80.

The separate 340-message model verifies KES 375 revenue, 200.85 expense, 174.15 gross profit and 46.44% margin. At 500 groups annual profit is KES 1,044,900. These are deterministic test assumptions.

Other tests exercise competing KES 70 holds against KES 100, price changes after quotation, duplicate payment references, invalid amounts, cancellation, interrupted fulfillment replay, unsigned callback refusal, signed concurrent duplicate deliveries, unknown provider acceptance, supplier rejection, free delivery, wrong sender, opted-out recipients, missing templates, cross-role access denial, sponsored spend and revocation, independent approval and direct ledger mutation refusal.

Browser scenarios cover the group quote and shortfall, lead sponsorship, platform report, ordinary member, disabled pilot, denied access, payment pending and credited receipt. The smoke test also exercised draft save, masked payment review, one intercepted prompt submission and budget submission. It found a missing submit type on shared buttons, corrected before the final smoke pass. No real STK request was made. Screen-reader, physical handset and live-provider testing remain outstanding.

## Reproduction and limitations

Use `npm ci`, then the repository scripts below. Run integration tests **only** on a disposable local database. Their reset helper truncates tenant tables. Bootstrap as in the CI workflow, apply all migrations, then provision app_tenant using the CI procedure. Never run tenant cleanup against staging or production.

```sh
npm run typecheck
npm run lint
npm run test:ci -- --runInBand
TZ=UTC npm run test:integration -- communications.test.ts
TZ=UTC npm run test:integration
TZ=UTC npm run test:integration:app-tenant
npm run build
```

An initial broad run exhausted local file slots during repeated resets. Frequent PostgreSQL checkpoints resolved it. Existing date assertions needed the CI timezone. Two suites timed out while contacting the unavailable test Redis host. Both passed on targeted rerun with a local unavailable Redis URL, as did the full restricted-role run using that configuration. This exercises existing cache fallback behavior. Live Redis was not validated. A later scratch replay in a cluster with a pre-existing app_tenant role stopped at historical migration 133. The clean replay followed the repository's role-provisioning order and succeeded.

Remaining checks include provider price and credential verification, cross-collector receipt concurrency, sandbox requests and receipts, production-equivalent retention and access review, volume testing, supplier invoices, actual approval workflows and backup restoration. See [implementation tracker](IMPLEMENTATION_TRACKER.md) before release.
