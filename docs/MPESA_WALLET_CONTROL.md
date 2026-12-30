# Forward M-Pesa reconciliation

Apply migration 276 before enabling the worker and callback changes. The new snapshot table is platform-only. Use the same environment and shortcode on both services. The existing database owner or privileged server role must be able to read and write the table. Do not grant tenant access.

At 05:00 EAT the worker requests the shared shortcode balance. A successful authenticated callback and a successful request acknowledgement must agree on both conversation IDs. The result has ten minutes to arrive. The first matched balance anchors the series and creates no financial entry. At 06:00 EAT the check requires a closing observation no older than six hours. With daily scheduling, the first comparison normally runs the following day.

The control compares the first available Working plus Utility balance plus cumulative net settled wallet activity through the latest observation with its available balance. The interval excludes the opening timestamp and includes the closing timestamp. Timestamps use callback receipt time, so delayed notifications can create timing differences. Currency arithmetic runs in PostgreSQL. The existing GL drift check continues separately.

Read the details of gl_cash_mismatch runs with basis wallet_movements_v1. The difference is observed minus expected KES. The GL breakdown separates documented physical cash from receipt-matched wallet entries within account 1001. It does not split or rename the chart of accounts. The control assumes one shared collection shortcode when provider payloads omit it. Unclassified postings, unsupported contributions, ambiguous transfers and duplicate references require review. Exception counts are evidence checks, not unique payments. Review unresolved items against provider statements, including fees, reversals and external transfers. A clean interval never clears the earlier GL alert.

A receipt conflict leaves the STK and payment pending and records existing_contribution_review in the STK run. Resolve identity using checkout, callback receipt, member and journal evidence. No automatic reversal, historical reallocation, receipt repair or backfill is included.

For rollback restore the previous worker and callback code together. Preserve the new table and evidence. Do not run corrective financial SQL as part of deployment.
