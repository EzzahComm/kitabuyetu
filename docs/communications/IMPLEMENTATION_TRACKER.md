# Prepaid communications implementation tracker

Reviewed 12 December 2026. Branch `codex/prepaid-communications-billing` started at main `94633ddf` and incorporates `8798e7ff`. No production DDL, activation, charge, credit or provider request is part of this work.

| Workstream | Status | Evidence or next action |
|---|---|---|
| Existing service and deployed configuration audit | COMPLETE AND VERIFIED | PREPAID_BILLING_AUDIT, catalog and deployment metadata only |
| Migration and wallet invariants | COMPLETE AND VERIFIED | 230 replayed on fresh PostgreSQL. Integration checks cover contention, immutable postings, direct-write refusal, liability and promotional separation |
| Commercial arithmetic and numeric examples | COMPLETE AND VERIFIED | Pricing tests and full 140-recipient synthetic acceptance scenario |
| Contract pricing and template registry | IMPLEMENTED, AWAITING EXTERNAL CONFIGURATION | No production seeds. Verify destination, sender, contract, tier, tax, FX and every approved template in WhatsApp Manager |
| Group authorization, reservation and delivery accounting | COMPLETE AND VERIFIED | Synthetic route-to-signature test, stale eligibility, duplicate confirmation, callback replay and unknown status tests. Scope limited to supported body templates |
| Daraja funding | IMPLEMENTED, AWAITING EXTERNAL CONFIGURATION | Mocked checkout/query, failure, cancellation, duplicate and recovery tests. Complete independent sandbox confirmation and cross-purpose receipt review |
| Live business sender | BLOCKED | Rotate previously shared credentials. Confirm production business account, sender ownership, Graph access, template availability and webhook subscription |
| Inbound | PARTIALLY IMPLEMENTED | Reply correlation, private unresolved queue and STOP. Needs routing support UI, retention and clarification workflow |
| Legacy subscriptions and SMS | COMPLETE AND VERIFIED | Pricing and SMS credits unchanged. Existing suites and targeted reruns in TEST_RESULTS |
| New multichannel automation | PARTIALLY IMPLEMENTED | Explicit scheduled WhatsApp within 24 hours. No cross-channel optimizer, automatic charged fallback, recurring automation or personalized batches |
| Group wallet and campaigns | PARTIALLY IMPLEMENTED | Group dashboard, pilot state, explicit STK confirmation, statements and CSV, filter, drafts, consent, campaign cancellation. PDF, date search, large directory pagination and per-recipient merge fields pending |
| Organization sponsorship | PARTIALLY IMPLEMENTED | Approved links, program checks, per-allocation quantity and cost limits, role restrictions, expiry, revocation. Add program-wide caps across offers and scoped program-manager delegation |
| Risk and balance alerts | PARTIALLY IMPLEMENTED | Per-wallet limits and re-armed officer alerts. Add officer selection, channel choice, forecasting, velocity controls and durable redacted alerting for aged cases |
| Platform reporting | PARTIALLY IMPLEMENTED | Price administration, monthly KPIs, indicative margins, category and version counts, simulation, approvals and review queues. Add date and tenant drilldowns, paid invoice matching, supplier adjustments and reconciliation case closure |
| Accounting | PARTIALLY IMPLEMENTED | Balanced platform subledger, referenced refunds and reversals. Finance sign-off, actual provider expense imports and approved tenant posting mappings still required |
| SMS conversion, personal charging and automatic debits | DEFERRED BY DESIGN | No conversion, unapproved payer, unattended prompt, personal spending, cash-out or automatic rollout |
| Production release | BLOCKED | Resolve operational, financial and provider checks, verify backup and restore, then obtain explicit authorization |

## Resume here

1. Keep all paid actions off. Review the migration, wallet protections, custom roles and operational dashboards. Review the legacy free-text change with support. Confirm access to old WhatsApp logs under existing tenant RLS policies before exposing additional channels.
2. Close the launch blockers above. Place the strongest safeguards first. Prove cross-collector uniqueness under concurrent callbacks and production-equivalent credential separation, payment exception recovery, retention for consent and message snapshots, program restrictions and supplier invoice reconciliation.
3. Run sandbox-only acceptance with verified bindings and private synthetic recipients. Check cron throughput, service windows, delivery pricing variants, escalation deadlines, queue age, spending alerts and refund approvals.
4. Obtain separate approvals for migration, restricted pilot and wider activation. Use DEPLOYMENT_RUNBOOK and RECONCILIATION_RUNBOOK. Maintain the decision log with evidence for every gate.

## Review order

`0a3fe33b` audit → `9fef4766` schema and pricing → `99ede96c` payer and reservations → `e962575c` funding → `29a5677f` delivery → `1e6f73f0` scoped routes and tests → `f5573e44` dashboards → `2968cfe6` sender protection → `811018d3` financial recovery → `9c6e68ac` finance notes → `07cfe381` drafts, exports and product availability → `209cb4d4` contention tests and rollout instructions. Apply the final migration file once from the branch head.
