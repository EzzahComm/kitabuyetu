# Member disbursements (migration 218)

Group → member payouts with separation of duties, Kitabu Yetu sign-off and automatic reconciliation of the
group ledger and the member ledger.

## Scope and funding audit

| Transfer                     | Suitable rail                                                                 | Pilot coverage                                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Group to a registered member | B2C `BusinessPayment` from the registered sender to the member's M-Pesa phone | Implemented for approved groups. The group funds the principal and estimated fee from account 1001.                                                        |
| Kitabu Yetu to a member      | B2C from a platform-funded account                                            | Future work. Identify the platform liability, approval chain and journal before sharing this transport.                                                    |
| Kitabu Yetu to a group       | B2B to a verified paybill or till if the group has a business account         | Future work. Verify beneficiary ownership, account reference and both sides of the transfer. Do not use an officer's personal number as the group account. |

Group account 1001 is an internal ledger balance. Daraja debits the registered shortcode. Confirm backing for the participating groups and reconcile the shortcode against provider statements. The balance check accounts for this pilot's outstanding claims. Other services and external operators can also spend a shared shortcode's funds between a query and payment. A balance response never guarantees a payment.

## Original workflow (migration 218)

| Concern           | Existing implementation (authoritative)                                                                                                                          | Used how                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Moving money out  | `disbursement_requests` + `disbursements.service.ts` (B2C spine, migration 066): balance lock, `reserved_amount`, idempotency key, dispatch, callback settlement | Extended — member disbursements are rows on the same table       |
| M-Pesa B2C        | `mpesa-b2c.service.ts` `initiateB2C` / `handleB2CResult`                                                                                                         | Unchanged path; callback now also posts the member journal       |
| Group ledger      | `journal_entries` / `journal_lines` via `postSystemJournal`, posting templates (`posting-templates.service.ts`)                                                  | New `member_payout` template, remappable per group               |
| Member ledger     | No separate table: member balances are derived (`computeMemberFinancialSnapshot`), history is the passbook union (`member-passbook.service.ts`)                  | Both now read the disbursement row — no second ledger introduced |
| Approvals ledger  | `settlement_approvals` (vendor payments, settlements, Changi$ha)                                                                                                 | Treasurer and Kitabu Yetu decisions recorded here                |
| Office check      | `group_members.role` via `getOfficerRole` (Changi$ha, migration 212)                                                                                             | Same live office lookup                                          |
| Platform sign-off | Changi$ha `awaiting_platform` stage + `/api/admin/*` super-admin routes                                                                                          | Same pattern                                                     |
| Notifications     | SMS trigger engine (`emitBusinessEvent`, deduplicated per rule + event id)                                                                                       | Three new events, emitted only after commit                      |
| Audit             | `audit_logs`                                                                                                                                                     | Every transition                                                 |

Defect found while investigating: a non-loan B2C payout (the spine's documented "any future group→member payout")
posted **no** group journal — cash left 1001 with only the Safaricom fee booked — and never touched the
recipient's balance. Member disbursements close that gap.

## Workflow

```text
Chairperson | Secretary   initiate        → pending_approval   funds reserved on 1001 (1002 for bank)
Treasurer (≠ initiator)   approve         → awaiting_platform
                          reject (reason) → rejected            reservation released, initiator notified
Kitabu Yetu (super_admin) sign off        → M-Pesa: approved → dispatched → completed (B2C callback)
                                          → legacy cash / bank rows: sign-off blocked; decline and resubmit via M-Pesa
                          decline         → rejected            reservation released, initiator notified
Initiator                 cancel          → cancelled           (before money moves)
```

Enforced three times: route permission `member_payouts.manage` (re-read live, not from the token), office checks in
`member-payouts.service.ts`, and the `enforce_member_payout_workflow` trigger (an initiator must hold the
chairperson/secretary office; leaving `pending_approval` needs a treasurer approval by someone other than the
initiator; money can only move after Kitabu Yetu's approval). The generic `/api/v1/mpesa/disbursements/:id`
approve/reject refuses member disbursements.

## Accounting

`member_payout` template (default): `DR 4001 Member Contributions / CR 1001 Cash` for the amount, plus
`DR 5001 / CR 1001` for the M-Pesa fee. 4001 is where `postContributionJournal` books contributions by default, so a
payout reverses the same account. A group that routes savings to `2101 Member Savings` remaps the debit line via the
posting-template override. Bank transfers credit 1002.

- **Atomicity.** Cash/bank: journal, `journal_entry_id`, reservation release and `completed` commit together; any
  failure (e.g. a missing account) rolls all of it back and the row stays `awaiting_platform`. M-Pesa: journal and
  `completed` are written in the result callback's transaction.
- **One reference.** `KY-DIS-000123` is on the disbursement, the journal entry, and the member passbook row.
- **Member balance.** Savings = completed contributions − completed `savings_withdrawal` disbursements.
  Withdrawable savings also subtracts in-flight ones, so the same savings can't be paid twice.
- **Concurrency.** Initiation locks the source account (`lock_group_cash_account`) and reserves the amount, so
  concurrent requests can't jointly exceed available funds; approvals lock the row (`FOR UPDATE` + status check), so
  a double or concurrent approval executes once.
- **Idempotency.** `Idempotency-Key` header on submit; callback replays and reposts are no-ops
  (`journal_entry_id` check); notifications are deduplicated by the trigger engine.

## Reconciliation for existing payouts

`GET /api/v1/member-payouts/reconciliation` checks every completed disbursement has a posted journal for the same
member whose amount lines equal what was paid. Issues: `missing_journal`, `journal_voided`, `amount_mismatch`,
`outcome_unknown` (M-Pesa timed out). `POST` re-posts missing journals (M-Pesa only — money already left).
The only way to get `missing_journal` is an M-Pesa payout whose group chart lacks a template account; the money has
left, so the row is marked completed and flagged rather than lost.

## API

| Route                                                                      | Who                                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET/POST /api/v1/member-payouts`                                          | officers (`member_payouts.manage`); POST: chairperson/secretary  |
| `GET/POST /api/v1/member-payouts/:id`                                      | detail + audit; `approve`/`reject` treasurer, `cancel` initiator |
| `GET /api/v1/member-payouts/eligibility?memberId=`                         | form pre-flight                                                  |
| `GET/POST /api/v1/member-payouts/reconciliation`                           | officers                                                         |
| `GET /api/admin/member-payouts`, `POST …/:id/approve`, `POST …/:id/reject` | super_admin                                                      |

UI: `/payouts` (group), `/admin/disbursements` (Kitabu Yetu). Members see completed and in-progress disbursements
in their passbook.

## Cashless rollout status

- **New member payout requests are M-Pesa-only.** The server schema rejects `cash` and `bank_transfer` for new submissions; the form does not offer those methods.
- Historical cash and bank-transfer rows remain readable and auditable. They are not deleted or rewritten. Any legacy request still awaiting platform sign-off is blocked and should be declined; ask the group to resubmit via M-Pesa.
- Bank-transfer automation through KCB Buni is a separate integration phase. Do not mark a new bank payout complete until the provider confirms the transfer and reconciliation is in place.

## Known limits / follow-ups

- Legacy cash and bank rows were recorded as paid at Kitabu Yetu's sign-off; this historic behavior is retained for audit display, not offered for new requests.
- Supporting documents: the codebase has no document-attachment store for group transactions; minutes or
  references go in **notes** / **payment reference**.
- "Request correction" is reject-with-reason followed by a new submission.
- Legacy dispatch and reconciliation behavior applies to payouts sent before the sandbox pilot.

## Cashless inflows and outflows (PR #245)

- New member payout requests are M-Pesa only; platform sign-off for legacy cash/bank payouts is blocked.
- Manual contribution entry creates pending obligations only; manual contribution CSV import/preview/commit is disabled.
- Contribution entry creates a pending obligation only. A client cannot submit an M-Pesa receipt or mark a contribution completed; only a verified provider callback/status confirmation can settle it.
- Existing historical cash records are preserved for audit/reporting and are not automatically rewritten or deleted.
- Manually typed M-Pesa receipt/reference values are rejected by the contribution, welfare, loan, share, dividend, billing, payout, and reconciliation entry points; a reference is not proof of settlement.

- Manual journal creation and draft posting reject accounts 1001 (legacy Cash/M-Pesa), 1002 (Bank), and any account named Cash, Bank, M-Pesa, or Mobile Money. Posting revalidates older drafts, so a draft created before the guard cannot be posted into a liquid-payment account. Historical posted journals remain unchanged.

## Group-wide mobile-money-only payment entry

New group-member financial payment records must not be entered or marked paid as cash, cheque, bank transfer, standing order, or other offline method. This applies to contributions, welfare pool payments and welfare disbursements, loan repayments and disbursements, share purchases/redemptions, dividend allocations, member payouts, and invoice payments. Historical cash/bank records remain readable and are not rewritten.

**No manual M-Pesa receipt entry is permitted.** A group leader, treasurer, platform administrator, or other client must not type a receipt/reference to create, complete, reconcile, or post a payment. Contribution forms can create pending obligations only. Completed inflows/outflows are created by verified M-Pesa provider callbacks or an equivalent provider status confirmation. Manual contribution CSV imports and manual invoice-payment entry are disabled.

The only human correction path is the existing audited reallocation workflow for an already-recorded provider-confirmed M-Pesa payment. It requires the immutable payment ID and verifies completed status, M-Pesa method, matching receipt, group, and amount. The original provider evidence is preserved; corrections are audited, idempotent, and subject to maker-checker approval above the configured threshold. This workflow currently covers M-Pesa-linked savings contributions only.

Unrouted receipts cannot be manually allocated to a member or used to activate a subscription. They may only be dismissed after review; a correction must use the eligible audited reallocation path. Manual share purchases/redemptions and dividend payment posting remain disabled until provider-backed allocation/disbursement flows are implemented. This phase does not implement KCB Buni transfer execution.

Additional pathways closed by the cashless audit:

- Organization wallet deposits and organization-to-group disbursements/approvals are disabled until real inbound/outbound provider transfers are connected. A ledger-only transfer is not proof that money moved.
- Group and organization SMS-credit top-ups require a matching completed M-Pesa STK payment with provider receipt, group, and exact amount. Manual grants and reference-only top-ups are rejected; the backfill script also accepts only receipt-backed STK payments.
- Fine collection requests and mark-paid actions are disabled until a verified M-Pesa callback can collect and settle fines.
- Generic manual journals cannot post to cash, bank, or M-Pesa/mobile-money accounts. Provider/system-generated postings remain available.
- Support and marketing copy now describe the M-Pesa-only contribution workflow; legacy cash/bank history remains available for read-only reporting.

## Group-to-member pilot (migrations 245 and 246)

Apply all payment migrations through 248 before deploying this branch. For groups enrolled in [WhatsApp approvals](WHATSAPP_PAYMENTS.md), both the chairperson and treasurer confirm before platform sign-off. A chairperson or secretary requests the payout, a different treasurer approves it, and an active platform super-admin signs off. Member withdrawals and disbursements require at least KES 100 in whole shillings. Available funds, savings eligibility, fees and provider limits still apply. The application sets no pilot ceiling or cumulative spending cap. The server checks group eligibility, the deployment environment, the designated live recipient and the minimum amount before reserving money and again before queuing the request. The dashboard keeps existing records visible while new payouts are paused. The legacy phone-only route is blocked for pilot groups. Approved loan disbursements retain their existing route.

| Event             | Effect                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform approval | Lock the request and group cash, validate the registered recipient and cash posting template, reserve the estimated fee, and queue one attempt with an immutable environment and sender.                                                                                  |
| Balance check     | Request Account Balance for `MPESA_B2C_SHORTCODE`. Require a matching response under two minutes old. Use KES utility funds for principal and the charges account for fees when reported. Otherwise require utility funds for both. Exclude working and collection funds. |
| Dispatch          | Recheck the group list, environment, sender, active membership and phone. Serialize claims by sender and subtract pending payouts and recent settlements. Submit B2C once.                                                                                                |
| Acknowledgement   | Save both provider IDs. An early callback waits for these IDs. The payment remains reserved.                                                                                                                                                                              |
| Successful result | Check the identifiers, receipt, amount and supplied recipient. Record the transaction, post the principal and fee, complete the payout and release the hold in one database transaction.                                                                                  |
| Unclear outcome   | Keep principal and fee reserved. Never automatically resend a payment. A missing result after ten minutes, lost acknowledgement, timeout, or incomplete response requires a late result or provider status check.                                                         |

All pilot results and timeouts use `POST /api/v1/mpesa/b2c` with a per-request, per-callback HMAC. Keep callback URLs and tokens private. The route stores evidence before acknowledging it. The five-minute `mpesa_replay_callbacks` worker resumes queued dispatch, replays unprocessed evidence, and flags stale requests. An Account Balance query can be repeated after its freshness window. A monetary request cannot.

### Recovery

1. Open **M-Pesa follow-up** under `/admin/disbursements` as a current super-admin. Use **Check M-Pesa status** for eligible unknown outcomes. Inspect `GET /api/admin/member-payouts/{id}/reconcile` for details. Check the environment, shortcode, provider IDs, candidate receipt, conflict flag, latest query time and pending evidence.
2. If journal posting fails, repair the group's accounts or posting template. The worker retries the stored confirmation and keeps the hold until the journal commits.
3. For an unknown outcome with a provider transaction ID, POST `{"action":"query_status"}` to that same route. The server selects the stored provider receipt and records the operator. Daraja must confirm the receipt, issuer, recipient, amount and final status before settlement or release. A query acknowledgement alone changes no money. Duplicate status requests are suppressed for two minutes.
4. If there is no provider transaction ID, trace the original request with Safaricom using the saved identifiers and request a result redelivery. Keep unresolved or contradictory evidence under review. Do not enter receipts by hand, release a hold by editing the database, or create a second payout.

### Live pilot for THE FIONA’S

Use live Daraja credentials on the production deployment only. This pilot uses a controlled live first payout in place of sandbox acceptance. Keep the full member number in the production secret store. The designated number ends in 8646.

1. Confirm the group is active, the registered phone matches the intended member, and the queue has no unexpected pending or unresolved attempts. Verify the recipient with the treasurer before approving a payment.
2. Review the available group funds, estimated fee and sender configuration. The minimum is KES 100 in whole shillings. No application maximum or cumulative pilot cap applies. Provider restrictions still apply.
3. Activation alone authorizes no transfer. A chairperson or secretary initiates a request. A different treasurer reviews and approves it in their own account. Kitabu Yetu then signs off separately. Preserve any additional WhatsApp confirmations. Never substitute a platform decision for the treasurer's approval.
4. For the first approved payout, verify the sender balance response, fee reservation, single dispatch and both provider identifiers. Reconcile the receipt, amount, recipient, statement, fee, journal and member passbook before expanding. Follow the recovery procedure above if the result is uncertain.

This scope covers member B2C disbursements only. B2B vendor payments and WhatsApp enrollment retain their separate approval processes.

### Production endpoints and activation

Safaricom's production host is `https://api.safaricom.co.ke`. The client selects it with `MPESA_ENV=production` and scopes cached OAuth tokens by host and credentials.

| Operation      | Method and path                                        |
| -------------- | ------------------------------------------------------ |
| OAuth          | `GET /oauth/v1/generate?grant_type=client_credentials` |
| Sender balance | `POST /mpesa/accountbalance/v1/query`                  |
| Member payment | `POST /mpesa/b2c/v1/paymentrequest`                    |
| Receipt status | `POST /mpesa/transactionstatus/v1/query`               |

Use the registered `MPESA_B2C_SHORTCODE`, `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_B2C_INITIATOR_NAME` and `MPESA_B2C_SECURITY_CREDENTIAL` or a password encrypted with the production certificate. Configure the production callback origin and independent callback secret in the deployment's secret manager. No changes to C2B, STK Push, B2B, QR, Bill Manager or reversal configurations are needed for this flow.

Deploy the recipient restriction before enabling production. Keep the settings scoped to the Kitabu Yetu production project.

- Set `MPESA_MEMBER_PAYOUT_LIVE_GROUP_IDS` to the single approved group UUID.
- Set the sensitive server-only `MPESA_MEMBER_PAYOUT_LIVE_RECIPIENT` to the registered phone in `254XXXXXXXXX` format.
- Set `MPESA_MEMBER_PAYOUT_LIVE_ENABLED=true` and redeploy the reviewed commit. Check availability in the group's payouts dashboard. Record activation and actual payment results separately.

To pause new sends, set the switch to `false` and redeploy. Keep the callback secret, original sender configuration and recovery worker available for in-flight results and read-only checks. Review queued attempts before resuming because they remain eligible for dispatch when re-enabled.

### Check the B2C float without making a payment

A current super-admin can open **Admin → Member disbursements → Safaricom B2C float → Check balance**. Check the environment and shortcode before interpreting the result. The utility amount is shared provider cash. The charges account is shown separately when Safaricom reports it. A missing, expired or failed result gives no assurance of available funds.

The admin POST to `/api/admin/b2c-balance` accepts no sender override. It sends one AccountBalance request using `MPESA_B2C_SHORTCODE`. Allow the HTTPS callback path `/api/v1/mpesa/callback/b2c-balance` on the configured callback origin. Redis must be available to both routes. Signed callbacks are matched to the inquiry and both Daraja identifiers. The admin GET stops returning amounts two minutes after the request. This inquiry creates no ledger entries, payout requests or reservations. Payouts still require their own balance check.

Group Treasury reads account 1001 for the authenticated group. The GET response at `/api/v1/mpesa/balance` now contains `balance`, `reserved`, `available` and `queriedAt` (or null if no active account exists). The legacy POST remains available for general reconciliation. Treasury refresh reads the ledger only.

Member payout requests lock group cash and check available funds after reservations. Savings withdrawals also check the member's completed contributions in that group less committed savings withdrawals. The contribution check is specific to savings withdrawals. Merry-go-round and other payouts may use pooled group cash. A successful shortcode inquiry grants no group spending authority.
