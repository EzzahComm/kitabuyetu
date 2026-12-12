# Reconciliation runbook

During an approved pilot, finance and operations should jointly close each Nairobi day. Use the Communications page in the platform console. Inspect the underlying records only through an approved privileged session. Preserve the case reference, original entry IDs and approver. Never paste callback bodies into tickets.

## Wallet and journal

```sql
select * from communications.reconciliation
where available_difference <> 0 or reserved_difference <> 0 or promotional_difference <> 0;

select w.id, w.reserved, coalesce(sum(q.unit_cents),0) as open_holds
from communications.wallets w
left join communications.intents i on i.wallet_id=w.id and i.billing in ('reserved','review')
left join communications.quotes q on q.id=i.quote_id
group by w.id having w.reserved<>coalesce(sum(q.unit_cents),0);

select t.id,t.state from communications.topups t
left join communications.ledger l on l.topup_id=t.id
where (t.state in ('credited','reversed')) is distinct from (l.id is not null)
or t.state='reconciliation_required';

select debit,credit,sum(mills) from communications.postings
where created_at >= date_trunc('day',now(),'Africa/Nairobi')
group by debit,credit;
```

Stop new reservations for any wallet with drift. Check entry identity, inclusive tax, source amount, beneficiary and receipt. Compare cumulative prepaid credits less debits with total available plus reserved. Compare promotional balances separately. Confirm net recognized revenue against billable events, supplier charges against invoice and currency version, and collections against Safaricom statements. A charge reversal leaves delivery expense intact.

## Conflicting M-Pesa identifiers

```sql
select topup_id, kind, observed_at
from communications.mpesa_conflicts order by observed_at;
```

Investigate every new hold and any `KY231` in callback processing. Compare the provider statement and retained callback with the original group payment, invoice or top-up in a privileged session. Use the case ID for escalation. Keep provider identifiers and phone numbers out of support tickets. Do not delete a claim, release a hold by changing the callback, or retry the prompt. Keep disputed funds unavailable until finance independently establishes the owner and approves a documented resolution. Automatic reallocation and release of identity holds are disabled.

## Exceptions

1. For a delayed STK attempt, compare merchant and checkout IDs, amount, phone and receipt against the provider. The existing replay job processes unhandled callbacks. Recheck payment queries Daraja again. A successful query without a receipt cannot unlock funding. Escalate missing evidence, duplicate receipts or unknown initiation to finance. Do not request a second payment to resolve the first.
2. For an unconfirmed dispatch, compare opaque correlation, provider ID, sender and pricing evidence. Never resend on a timeout. A valid later signed status can resolve a pending hold. Review unmatched or conflicting evidence against the supplier statement. Late events cannot automatically overdraw funds.
3. With verified nonbillable evidence, submit a release using the intent ID. To correct a settled charge submit a reversal using the ledger ID. After an external refund is evidenced, submit a refund referencing its purchase entry. A different super administrator must approve. The database refuses insufficient funds. Escalate partial refunds, disputed balances and missing provider costs for manual review.
4. Run the checks again, record the evidence and close only after all differences are explained. Preserve original rows. For unresolved discrepancies keep the wallet frozen and new spending disabled.
