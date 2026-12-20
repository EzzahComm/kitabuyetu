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
