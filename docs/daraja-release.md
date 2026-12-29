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

## B2C payment authorization

When Safaricom returns HTTP 401 `401.002.01` during dispatch, check the stage
reported by Treasury. An OAuth error occurred while obtaining the token. A B2C
payment authorization error occurred when presenting the token to the payment
endpoint. A successful OAuth grant or AccountBalance response does not verify
permission to use the B2C payment product.

1. In the production Daraja app, verify the Business to Customer product and
   approved API version for the sender in `MPESA_B2C_SHORTCODE`. Verify that
   the configured initiator has permission for the `BusinessPayment` command
   and that its encrypted credential is for that initiator and environment.
2. If Safaricom has provisioned a dedicated app, set both
   `MPESA_B2C_CONSUMER_KEY` and `MPESA_B2C_CONSUMER_SECRET` from that app in
   the matching deployment environment. Leave both unset if the shared Daraja
   app is provisioned for B2C. Keep the sender, initiator and API version
   aligned with the provider's configuration. Do not replace OAuth credentials
   used by B2B, collections, balances or transaction-status queries.
3. B2C dispatch obtains a fresh OAuth grant before a single payment request.
   The deployment configuration check reports whether a dedicated pair is
   present without printing the credentials. It makes no network calls.
   Validate B2C permission through the provider app and isolated sandbox before
   hosting a new live payment. Reconcile any existing hold independently.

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
   For older below-minimum requests, a separate authorized officer can reject
   and release the hold. Never increase a request automatically.
3. For B2C below KES 10,000, have the chairperson who created the request confirm it.
   Check that a different officer cannot confirm it and that KES 10,000 requires
   Kitabu Yetu review. For B2B, verify the maker is blocked from approval and
   approve with another authorized Treasury manager.
   Match both provider conversation IDs to the callback. Check one receipt, one
   balanced journal, the correct fee and release of that payment's hold. Replay
   the callback and verify unchanged balances. Test a rejected transfer and an
   ambiguous timeout. Keep the latter reserved until reconciled.
4. For a pilot member use the registered member workflow, including treasurer
   and platform sign-off, balance query and receipt confirmation. Do not change
   the designated payout recipient when an officer changes their login number.
5. Record sandbox evidence separately for each rail. Local provider mocks do
   not establish Safaricom entitlements. Keep production rollout on hold until
   the sandbox callbacks, reconciliation and hosted checks pass.

## Reconcile an unacknowledged vendor transfer

1. Locate the vendor payment and its `vendorPayment.submit` audit event. The
   `requestId` is the OriginatorConversationID sent to Daraja. The event records
   preparation to send. Acknowledgement and settlement require separate evidence.
2. Ask the authorized M-Pesa operator to trace the request in Safaricom's records.
   Use the outgoing request ID, the sender shortcode, amount, recipient and
   dispatch time in UTC. If an older payment has no outgoing request ID, use
   the remaining details and ask for a provider support reference.
3. Confirm the final outcome before any resend or release of the hold. If
   Safaricom reports success, obtain the receipt and have operations match it
   to the original payment and journal. If Safaricom confirms failure or that
   it never received the request, have operations reconcile the original hold
   using the provider evidence. Keep the hold while the result is unresolved.
