# WhatsApp settlement

The existing callback is `https://kitabuyetu.co.ke/api/v1/webhooks/whatsapp`. Keep GET challenge verification and POST HMAC verification separate. Check the raw request with the app secret before parsing, the configured business and sender before processing, and the original recipient, provider message ID or signed opaque intent correlation before settlement.

A super administrator records the approved template under **Communications → Approved WhatsApp templates**. Confirm current approval in WhatsApp Manager before entering the template. Automated synchronization would require separate review of `whatsapp_business_management`. The registry does not request that permission.

The free-text composer is preview-only. Existing automated SMS uses its own segment billing. The paid path supports a manually attested approved template with ordered text body parameters. It rechecks the template, sender, membership, subscription, payer, consent, schedule, cutoff and funding status before dispatch. Only a provider-approved purpose is eligible. Do not enable OTP, media, buttons or personalized financial receipts on the shared-parameter bulk composer.

Cron claims queued rows with `FOR UPDATE SKIP LOCKED`. Each claim commits before the HTTPS call. A definite rejection releases the hold. Unknown acceptance goes to review and cannot trigger a retry or SMS fallback. An authenticated event may race the HTTP response. The opaque intent reference permits early matching. A signed event without a match remains restricted for review.

| Verified event                                                                | Financial effect                             |
| ----------------------------------------------------------------------------- | -------------------------------------------- |
| Accepted, sent or read alone                                                  | None                                         |
| Delivered, matching category and regular pricing without conflicting evidence | Charge snapshot once                         |
| Delivered, matching category and recognized free pricing                      | Release once                                 |
| Failed without contradictory billability or delivery evidence                 | Release once                                 |
| Missing pricing, inconsistent category or unknown result                      | Preserve hold and review                     |
| Late contradictory event                                                      | Flag for review, preserve completed movement |

Pricing evidence is independent of read state. Expired unresolved attempts are escalated. The review deadline never authorizes automatic spending. Incoming messages carry no charge. With inbound processing enabled, a quoted reply must match the original active member and sender. Only routing metadata is retained. Unmatched records remain private. STOP, UNSUBSCRIBE and ACHA in text, template buttons or interactive button replies suppress the number across existing consents. Keep inbound disabled pending live isolation checks.

Consult [Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/), [webhooks](https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/) and [business messaging policy](https://business.whatsapp.com/policy) for the selected Graph version. No live subscription, sender binding, approval or delivery was established by local tests.
