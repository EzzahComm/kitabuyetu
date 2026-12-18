# Enterprise billing in preview

## Rollout

Apply migration 241 after migrations 238–240 on an isolated preview database. It adds invoice attribution and attempt tracking without rewriting dates, settled amounts, or old STK outcomes. Use the same ENTERPRISE_BILLING_LIFECYCLE_ENABLED=true setting on the application and workers. Use synthetic records and mocked providers for tests. The flag defaults off.

Only coverage with an explicit trial policy gets the new invoice window, grace period and read-only transition. Existing customers with unknown trial starts retain their original behaviour. Verify each pilot agreement separately before any approved production enrolment. Do not recreate organisations or infer trial commencement from the registration date.

The flag controls lifecycle timing, stale prompt queries and the reconciliation report. The new receipt checks, role restrictions and attempt tracking apply after deployment even when the flag is off. An active organisation lead may request STK. Team members can still view billing under existing permissions.

## Timing and money

The end of coverage is the later of the trial end and paid-through timestamp. An eligible paid plan has one invoice per organisation and coverage end. The existing invoice job and billing page use the same insert with a unique constraint. Five 24-hour periods before the end is Day 55 of a 60-day pilot. Issuing an invoice does not initiate a payment. The existing job sends an invoice PDF and link to authenticated Enterprise Billing. Stage 3 can use the invoice when separately enabled and consented.

Grace starts at expiry and ends exactly five 24-hour periods later under the default policy. Portal access continues during grace. No new bundled SMS allowance is granted solely due to grace. After grace the server permits selected Enterprise GET operations, billing, payment and notification preferences. Operational changes return HTTP 402. The underlying organisation, linked groups and other subscriptions remain intact. A compliant callback settling the full monthly balance extends coverage once from the latest of now, trial end and paid-through time. Partial payments leave the remaining balance due. A replaced plan or stale cycle on a policy-bound invoice requires review. Do not request a second payment while resolving a discrepancy.

## Reconciliation

- The five-minute scheduler queues a bounded STK check. Each invocation checks one pending attempt older than five minutes. Provider queries are spaced at least ten minutes apart per attempt. Monitor queue age as volume grows.
- A provider success without validated callback evidence goes to review. A signed-in super-admin can see exceptions at /admin/organizations/[id]. Compare the invoice reference, M-Pesa statement, request IDs and callback audit. Use the existing authenticated callback replay path for a verified late callback. Never mark a subscription paid by hand.
- The 02:00 Africa/Nairobi audit reports counts of inconsistent receipt totals, overpayments, stale plans, missing coverage and unresolved prompts. It checks stored receipts against invoices. This does not import an independent PayBill settlement statement. Do not treat a clean internal audit as a provider balance certification.
- Existing callbacks and receipts remain authoritative. Resolve overpayments through the approved finance process. The report never issues refunds or changes balances.

## Verification and rollback

The integration fixtures truncate tables. Always use a disposable database. Run the enterprise-billing-cycle, enterprise-trial-billing, enterprise-lifecycle, enterprise-whatsapp and customer-health suites alongside the existing tenant-role tests.

To halt the rollout pause affected workers and evaluate current grace users before disabling the flag. Disabling it restores the earlier expiry gate, which can end grace access. Preserve open invoices, pending attempts, callback audit records and all receipts. Do not drop migration 241 after use. Reconcile outstanding requests before reverting to an older application that cannot enforce the new plan binding. No production migration is included in preview verification.
