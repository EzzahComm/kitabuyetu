# Daraja rollout

The [Safaricom catalog](https://developer.safaricom.co.ke/apis) lists GET OAuth v1,
M-PESA Express push and query v1, C2B registration v2, and
[Business to Customer v3](https://developer.safaricom.co.ke/apis/BusinessToCustomer).
The public catalog describes sandbox routes. It does not establish production entitlements.

Leave MPESA_B2C_API_VERSION unset for existing v1 payouts. Use v3 only with
a provisioned app after sandbox acceptance for success, timeout, callback
authentication and reconciliation. The v3 client issues one POST with a unique
OriginatorConversationID. Check provider records before any manual resubmission.
To revert, restore v1 and redeploy after reconciling outstanding attempts.
No callback re-registration is required by this release.

OAuth tokens are scoped by deployment environment, API host, consumer key
and shortcode. Separate preview database, cache and payment credentials before
performing any hosted preview payment tests.

## Outbound payout acceptance

The minimum is KES 100 per vendor, member or loan payout in whole shillings.
Bank settlements and gross campaign withdrawals share the default minimum.
The group chairperson creates and confirms Treasury B2C vendor payments below KES 10,000. For KES 10,000 or more, contact Kitabu Yetu. The app blocks new requests and dispatch on this route until platform sign-off is implemented.
A higher campaign policy still applies. The campaign default fee is 4% of gross,
plus the applicable M-Pesa charge. Vendor and settlement records use the field
`platform_fee` for the configured M-Pesa tariff. It is a group expense.
At KES 100 the seeded B2C tariff is zero and the B2B tariff is KES 3.
Check current tiers with `mpesa_charge_for_amount` before reconciling.

1. Use an isolated sandbox database, cache and public HTTPS callback origin.
   Configure sandbox OAuth, sender shortcodes, initiator and encrypted credential,
   callback token and sandbox test recipients. Keep live pilot settings off.
2. Test KES 99 rejection and KES 100 reservation for a phone and a PayBill.
   Confirm the maker cannot approve. For older below-minimum requests, a separate
   authorized officer can reject and release the hold. Never increase a request automatically.
3. Approve with another Treasury manager. Match both conversation IDs to the
   callback. Check one receipt, one balanced journal, correct fee and zero hold.
   Replay the callback and verify unchanged balances. Test a rejected transfer
   and an ambiguous timeout. Keep the latter reserved until reconciled.
4. For a pilot member use the registered member workflow, including treasurer
   and platform sign-off, balance query and receipt confirmation. Do not change
   the designated payout recipient when an officer changes their login number.
5. Record sandbox evidence separately for each rail. Local provider mocks do
   not establish Safaricom entitlements. Keep production rollout on hold until
   the sandbox callbacks, reconciliation and hosted checks pass.
