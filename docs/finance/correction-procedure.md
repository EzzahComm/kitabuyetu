# Review procedure for historical M-Pesa corrections

Use [FIN-20261216-01](approvals/FIN-20261216-01.md) as a worked request. For each new incident, start from the [blank decision record](approvals/TEMPLATE.md). Reset all decisions to pending, replace the evidence, totals and identifiers, and obtain separate decisions. Previous decisions apply only to their original scope. Existing production, finance and maker/checker controls continue to apply.

1. **Prepare.** Identify the source transaction, payment, checkout, recipient, journal, receipt, amount and status. Compare the provider statement or stored callback and provider query independently. Check ownership, reversals, prior corrections, fiscal periods and offsets. Keep raw records in the restricted finance workspace. Separate missing links from duplicates and exceptions.
2. **Bind the request.** Run the read-only report in a restricted session. Filter to the intended scope and review each row. For the December request, wrap the [STK query](../../scripts/ops/reconcile-stk-receipts.sql) without its final semicolon as follows.

```sql
SELECT finding, count(*) AS cases, sum(amount) AS kes,
       encode(sha256(convert_to(string_agg(case_digest, ',' ORDER BY case_digest),'UTF8')),'hex') AS fingerprint
FROM ( /* STK report */ ) reviewed
WHERE purpose='contribution' AND recovered AND transaction_status='pending'
GROUP BY finding;
```

3. **Review.** Record the proposed entries, effective date, intended balance changes, exclusions, evidence limitations, responsible officers, reviewer decision and production authorization reference. Verify reviewer authority and applicable separation of duties independently. A fingerprint identifies the record set. It does not verify signatures or replace a fresh check of mutable state.
4. **Rehearse.** Use synthetic records on isolated PostgreSQL. Test the exact accounting movements, stale or conflicting evidence, failure rollback and repeated execution. Never run the historical bulk backfill as a substitute for approving specific cases.
5. **Execute only after approval.** Revalidate and lock the selected records in a transaction. Stop on any changed evidence, competing ownership, prior allocation, reversal, closed period, offset, balance mismatch or missing authority. Use current Nairobi accounting dates for contra entries. Preserve original postings. Do not void and contra the same journal. Keep corrections separate from provider settlement and live messaging.
6. **Verify and close.** Reconcile completed contributions, ledger lines, stored balances, allocation history and audit records to the approved totals before commit. Roll back on any mismatch. After commit verify again in a separate read-only session and record the outcome. A later correction needs a new review. Never delete audit history or repeat an external payment.
