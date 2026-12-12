# Release evidence • 12 December 2026

[Draft PR 302](https://github.com/EzzahComm/kitabuyetu/pull/302) incorporates main `8798e7ff`. No test used a customer balance, actual M-Pesa prompt or outbound WhatsApp request. The provider clients were mocked for integration tests. No credentials or fixture payloads are required to review this report.

## Results

| Check                         | Evidence                                                                                                                                                                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration chain               | 253 SQL files through `20261212181815_232_mpesa_dispute_review.sql`. The PostgreSQL 17.6 rehearsal ran through 229 on a fresh cluster and 230–232 on a restored physical copy of the synthetic database.                                                                                |
| Schema privacy                | Verified anon, authenticated and app_tenant lack schema usage, access to read claims and conflicts, and permission to execute the registration trigger directly. The existing separate role suite passed 27 tests across four suites.                                                   |
| Financial and API integration | 58 tests passed in nine targeted suites, including all 26 communications cases, STK, C2B, enterprise billing, reconciliation and definer exposure checks. All 26 communications cases passed again with the restricted tenant pool enabled. The private subledger uses the server pool. |
| Broader integration           | Before 232, [CI at dcbc84da](https://github.com/EzzahComm/kitabuyetu/actions/runs/49001962162) passed 628 tests with 15 skipped in each of the default and restricted runs. Counts overlap the targeted suite. No totals are added across runs.                                         |
| Unit                          | 126 passing suites, 1,242 passing tests and 10 existing TODOs.                                                                                                                                                                                                                          |
| TypeScript and format         | `npm run typecheck` passed. Full repository formatting and brand checks passed. `git diff --check` passed.                                                                                                                                                                              |
| ESLint                        | `npm run lint` returned zero errors and 30 existing warnings.                                                                                                                                                                                                                           |
| Next production build         | `npm run build` passed, including the group, organization and admin pages and API routes. The isolated build warned about Edge runtime, missing tenant pool and unconfigured queue credentials. Build validation is independent of deployment.                                          |
| Responsive smoke              | Chromium with the production build, local synthetic session and intercepted API responses. No horizontal overflow at 375, 768 and 1,440 pixels across eight scenarios. A separate PostgreSQL route test covers durable behavior.                                                        |

## Collection ownership checks

Three transactions competed for the same synthetic receipt through group payments, enterprise settlement and wallet fulfillment. Total posted value across all three remained KES 100 and exactly one receipt claim committed. Additional cases covered group mirrors, a case variant, competing checkouts, rollback and retry, a substitute receipt after a dispute and attempted replacement of a bound identifier.

On a separate disposable database at migration 230, the preflight counted one conflict for two different groups. Applying 231 failed with `KY231` and rolled back its schema changes while retaining the original payment. With matching group fixtures the preflight returned zero rows and migration 231 created one shared claim. This rehearsal used synthetic data. Historical production data and lock duration remain unverified.

## Dispute review and restore rehearsal

A cleanly stopped PostgreSQL 17.6 fixture through 229 contained two groups, 5,001 payment rows and a matching transaction mirror. The physical copy started separately on loopback. After applying 230, the preflight returned no collisions. Migrations 231 and 232 completed. A checksum over the original payment rows, their count and their total were unchanged. The restore contained 5,001 receipt claims. The [verification query](../../scripts/ops/verify-mpesa-claims.sql) returned five zero counts. A rolled-back negative test removed one synthetic claim and disabled one trigger. Verification detected both problems.

Tests used independent reviewers and checked concurrent proposals and approvals, payer exclusion, inactive access, invalid evidence input, corrected proposals, immutable history, preserved receipt ownership, unchanged wallet balances, explicit new prompts and late success handling. A success stored before approval blocked closure of a missing checkout. Contradictory evidence after closure raised an error for durable callback handling.

Chromium with intercepted APIs exercised the review form, required confirmation, decision and closed case at 375, 768 and 1,440 pixels. The independent database and route tests exercised authorization and real persistence.

The connected Supabase project listed only its main branch. The physical fixture was synthetic. A later rehearsal used a separate masked snapshot of payment identifier relationships with synthetic values for all other fields. Original customer identifiers stayed at the source. Neither exercise restored an entire production database.

## Encrypted logical recovery

On 12 December 2026 the [recovery utility](../../scripts/ops/postgres-recovery.py) exported the masked pre-230 PostgreSQL 17.6 application fixture with PostgreSQL 17.12 clients. The role dump excluded passwords. The export streamed directly to age encryption with a disposable test recipient. The source server was stopped before the final restore. A newly initialized PostgreSQL cluster accepted only a private Unix socket. All 198 public table fingerprints, policies, constraint inventory and extension versions matched. Applying 230–232 on the recovered cluster preserved the original table fingerprints and passed the payment verification query.

The drill rejected an incorrect decryption identity, altered verification pin, truncated archive, unavailable source and missing remote connection configuration. The failed export left no partial backup. The rehearsal removed its scratch cluster. PostgreSQL rewrote 29 CHECK expressions on the initial logical restore. Their identities matched. The tool compares CHECK inventory and validation properties, not expression equivalence.

The production catalog showed 42 additional managed tables, which were outside this fixture. Full hosted recovery remains blocked. See [requirements and verification limits](DATABASE_RECOVERY.md).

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

Remaining checks include provider price and credential verification, historical receipt preflight, sandbox requests and receipts, production-equivalent retention and access review, volume testing, supplier invoices, actual approval workflows and backup restoration. See [implementation tracker](IMPLEMENTATION_TRACKER.md) before release.
