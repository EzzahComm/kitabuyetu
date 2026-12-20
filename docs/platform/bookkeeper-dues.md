# Member dues and budgets

## Issue dues

An officer with accounting.manage can open **Accounting → Dues & invoices** in a subscribed Bookkeeper workspace with savings enabled. Set the plan name, amount in KES, first due date and frequency. A monthly plan starting on 31 January falls on the last day of February and returns to 31 March. Quarterly and annual dates follow the original day where possible.

1. Choose a cycle and one member or all active members. Check the confirmation before issuing. No scheduled job, message or debit runs automatically.
2. The same plan, membership and due date can be billed once. Repeat a batch to include newly active members. Amount changes apply to future issues. Pause a plan to stop issuing from it.
3. Open a member statement to view, print or save an invoice as PDF. To cancel an unmatched invoice, record a reason. Voiding keeps that cycle reserved on the original plan. Use a separate correction plan for a replacement.

Issuing an invoice records an obligation. The dues balance falls only after a provider-confirmed M-Pesa contribution is matched. Avoid creating a second pending contribution for the same obligation.

## Match a payment

Select a member and a completed KES M-Pesa contribution. A receipt needs a matching allocated PayBill or STK payment and a posted, non-test contribution journal. Subscription receipts, loan repayments and unallocated funds are excluded. The officer can edit the oldest-first suggestion or split a receipt manually across up to 100 invoices per submission. A partial payment leaves a balance and any unused receipt amount stays available.

Undoing a match requires a reason. It releases the link only. Use the existing electronic payment and accounting workflows for refunds and journal corrections. A reversed payment or voided journal stops reducing dues balances. Review and undo any inactive match before applying another receipt to that invoice.

## Manage budgets

In **Accounting → Budgets**, enter a period and one planned amount per active account. Save and review the draft, then activate it. The comparison uses posted non-test entries in the period. Positive variance on an expense account means spending exceeded the plan. Closing the budget keeps the comparison available. The comparison continues to reflect ledger corrections.

## Release checks

Check version `20261217020705` (238_member_dues) before rolling out the application. Apply it only where absent. It adds group-scoped plans, invoice snapshots and payment matches without backfilling financial data. Test with two isolated groups and the tenant database role. Verify repeat issuance, a split with an unused balance, a concurrent retry, a payment reversal, an out-of-period journal, and rejection of manually entered deposits and payments. Reconcile the M-Pesa settlement and contribution income entries before and after matching. Confirm that draft edits and activation work for a treasurer. Review the existing provider callback and ledger posting in staging before relying on live receipts.

For rollback, deploy the prior application and retain the three tables and audit history. Matching creates only a link to the existing payment and journal.
