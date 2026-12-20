# Kitabu Yetu enterprise release assessment

**Decision — keep production on hold.** The preview code passed the checks below. Hosted authentication, vendor accounts, real settlement reconciliation and a supervised rollback drill still need evidence. This assessment authorises no live data changes, sends or deployment.

## Evidence

Validation started from preview f06b43aa and includes the Stage 10 changes in this commit.

| Check       | Result and limits                                                                                                                                                                                                                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build       | Next.js production build and TypeScript passed with the environment proxy and CA settings restored for Google Fonts. Changed files passed ESLint. Build used a disposable admin URL. Never use that fallback for tenant traffic.                                                                                                                                                     |
| Unit        | 1,352 passed in 150 suites, 10 TODO.                                                                                                                                                                                                                                                                                                                                                 |
| Integration | 82 tests across 21 selected enterprise, platform, social and M-Pesa suites passed. A final run covered 12 tests across four suites including one new cross-stage scenario. 83 distinct tests overall. The repository-wide integration suite was not run.                                                                                                                             |
| Cross-stage | A synthetic pilot enrolled, consented, received a health assessment and settled once despite a duplicate receipt. A mocked WhatsApp confirmation, ClickUp and Slack deliveries and management counts agreed. Sheets and publishing used separate provider fixtures.                                                                                                                  |
| Isolation   | PostgreSQL 17 applied all migrations through 244 from scratch. 27 tests passed using a separate app_tenant connection without bypass privileges. All nine new platform-only tables had forced RLS and denied authenticated SELECT and app_tenant TRUNCATE.                                                                                                                           |
| Layout      | Chromium rendered actual components with test data at 360, 390 and 1440 pixels. Operations, customer setup with WhatsApp settings and social review had no horizontal overflow. The period selector changed the report. Editing a caption disabled approval. This excluded the authenticated shell and live APIs.                                                                    |
| Scale       | A rolled-back synthetic transaction inserted 5,000 active organisations, subscriptions and complete assessments. Operations returned 5,000 ready accounts in 26 ms. Customer Success and Finance source queries each returned 5,000 rows in 244 and 68 ms respectively. One local run with sparse invoice history gives no capacity guarantee for hosted traffic or provider writes. |

The dashboard now checks the actual WhatsApp client configuration alongside lifecycle switches. A fresh scan may process a second page only after a full first page and with more than ten seconds of tick budget remaining. Separate transactions limit lock duration. At five-minute intervals the theoretical daily ceilings rose from 3,840 to 7,680 health checks and from 3,600 to 7,200 WhatsApp preference checks. Repeat eligibility, contention, retries and late ticks reduce unique coverage. Confirm oldest due age and actual coverage under load. Sheets stops above 5,000 rows per snapshot. Implement paging before exceeding that limit. Pending STK reconciliation currently checks one attempt per tick. Monitor the backlog before expansion.

## Security and operational gates

- Keep secrets server-side in distinct preview and production environments. Use separate test destinations and a non-production database. Verify tenant and admin URLs use different roles, enforce tenant RLS and confirm access denial after role revocation. Restrict provider access to authorised staff, review retention and data transfer terms, and avoid copying payloads or credentials into diagnostics.
- Runtime npm audit reported five moderate entries tied to a glob ignore-pattern advisory via ExcelJS, with zero high or critical entries. The application uses in-memory workbook exports. No direct glob ignore use was found there. The proposed automatic remediation downgrades ExcelJS to 0.3.0. No forced dependency changes were made. Review upstream fixes and regression-test exports before accepting a change. GitHub reports four moderate alerts on the default branch separately.
- Before any hosted test, verify preview project, Git SHA, database identity and all disabled switches. Check CEO and administrator access, denial for coordinators, mobile navigation and session expiry. Review existing cron and outbound jobs separately. Disabling the new features does not stop existing invoice, email or payment processing.
- Finance must match receipts and coverage against independent PayBill statements. Internal invoice checks do not certify bank reconciliation. Verify actual pilot dates and plan terms individually. Never reset an existing trial.
- Meta requires a test sender, valid signatures, verified leads, consent, approved English and Swahili templates, successful STOP handling and a capped messaging budget. Verify the group wallet remains unchanged.
- Confirm private ClickUp space and lists, token, signed callbacks and internal Slack bot channel membership. Verify duplicate and timeout recovery in private test destinations. Restrict names and identifiers to approved audiences.
- Provision Google Cloud identity using the Stage 7 guide, review the preview trust boundary and restrict access to the three preview workbooks. Test refresh, removal and permission revocation with synthetic data. No live Google identity was verified.
- Validate separate Sanity signing credentials, approved model budget, second-person review and a non-publishing Zapier test path. Check brand, media and target accounts in Metricool. A successful HTTP handoff is not publication evidence.

## Monthly budget scenarios

These are illustrative KES planning assumptions, not vendor quotes or observed bills. Run `node scripts/ops/enterprise-costs.mjs` with current contract inputs. The model assumes KES 15,000 fixed monthly for hosting and team tools, 12 AI generations at KES 10 each, 75% opt-in, six billable templates per opted-in organisation at KES 3 each, and KES 5 per organisation for variable infrastructure. One lead per organisation is assumed. Excludes taxes, payment fees, SMS, labour, advertising and tier upgrades. Replace blended rates with actual Meta category prices, seat counts and usage tiers before budgeting.

| Organisations | Monthly KES | KES per organisation |
| ------------: | ----------: | -------------------: |
|            10 |      15,305 |             1,530.50 |
|           100 |      16,970 |               169.70 |
|           500 |      24,370 |                48.74 |
|         1,000 |      33,620 |                33.62 |
|         5,000 |     107,620 |                21.52 |

At KES 6 per template the 5,000-organisation scenario rises to KES 175,120. Configure monthly spend alerts and review actual usage after each expansion.

## Rollout and recovery

1. Rehearse on an isolated clone with synthetic data. Snapshot schema, counts, invoice balances, coverage dates, feature flags and queue positions. Restore a backup into a separate database and compare. Never point integration tests at shared databases because their cleanup truncates data.
2. Obtain separate approval for production deployment and any live records or external messages. Verify project and release SHA, backup recovery point and named engineering and finance owners. Apply pending migrations 238–244 in order before starting matching workers. Keep new feature flags off. Verify current customers, ledger totals and working integrations against the baseline.
3. Enable health first and verify report access. Use an isolated pilot environment for tenant-specific trials because provider flags are global. Validate billing, WhatsApp, ClickUp, Slack, Sheets and marketing independently using the Stage 1–9 guides. Review pending jobs and provider limits before enabling each destination. Require a full daily cycle and successful reconciliation before expanding.
4. Stop expansion on any unauthorised access, duplicate charge or message, incorrect entitlement, consent failure, unexplained receipt difference or unresolved provider timeout. For operational triage investigate health snapshots over 36 hours old, Sheets refreshes over 30 minutes old and ambiguous delivery reservations over ten minutes old.
5. Disable affected producers and workers, preserve job IDs, evidence and receipts, and pause downstream Zaps or schedules separately. Keep verified payment ingestion available. Revert to the last compatible application and worker release only after checking queue types. Retain additive tables and financial history. Never restore a stale backup over new payments.
6. Reconcile provider IDs, timestamps and balances before replay. Never blindly repeat an uncertain send or charge. Replay only verified missing events with original deduplication keys. Recheck access, STOP preferences, balances and failed jobs. Require owner sign-off before resuming.
