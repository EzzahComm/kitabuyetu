# Malakisi shop

Deploy the static HTML, CSS, SVG, JPG, WebP, JSON and JS files to the Safia Vercel project. Rebuild the five illustrated landing pages after changing index.html with python build.py in a development environment with Chromium and Playwright.

## Selling from the dashboard

Sign in with an authorised coordinator account and open Enterprise → Website editor → Products & prices. The assigned super admin can also use the external site editor on the Safia organisation record. Enter a product name, description, price in KES and stock on hand. Use separate listings for sizes. Upload an approved photo under 2 MB, select Available, and publish. An international WhatsApp number is optional. A blank number still permits direct online requests for tracked products.

After publishing, share each live item through Facebook or WhatsApp. The share window requires manual confirmation. Product links use a persistent inventory ID. The five illustrated examples remain quote-only. No payment or message is sent automatically.

## Handling orders

In Website editor → Orders, check the phone number, total and requested delivery. Contact the buyer privately. Confirm only after agreeing on delivery and checking availability. Pending requests leave stock untouched. Confirmation reduces both published and draft stock. Mark fulfilled after delivery or cancel a confirmed order to restore units. Resolve orders before removing or renaming a listing. Never post buyer details to social channels.

The inbox is private. Only collect contact and fulfilment details. Before taking orders, designate staff for response and customer data retention. No live staff access is provisioned by this change.

## M-Pesa for confirmed orders

After agreeing on delivery separately, confirm the order. In Orders, copy its private payment link or send it to the buyer via WhatsApp. Never post that link publicly. The customer checks the order using its original Kenyan mobile number, then explicitly requests the M-Pesa prompt. Only the phone prompt accepts a PIN. The shop accepts whole-shilling merchandise totals from KES 1 to KES 250,000. The existing Kitabu Yetu PayBill is used.

Check the paid status and receipt in Orders before releasing paid goods. Pending or review states block repeat prompts and order changes. Verify exceptions against the PayBill statement and callback audit before taking further action. Never treat a screenshot or STK initiation as settlement. A confirmed payment cannot be cancelled in this screen.

Each verified receipt creates one posted journal in the organisation ledger. Debit 1105 Due from Kitabu Yetu and credit 4105 Shop sales. The dashboard totals verified receipts where settled_at is null. Fees, refunds and reversals require separate reconciliation with finance.

Production requires migration 280, the existing Daraja production configuration and SAFIA_SHOP_MPESA_ENABLED=true. Removing the flag stops new collection links and prompts. Callback and scheduled verification remain available for outstanding attempts. Unmatched attempts are marked for review after 24 hours.

### Backoffice settlements

In Safia’s organisation record, a platform super administrator requests the gross value of one verified collection. A different super administrator checks the recipient and amount before rejecting or choosing **Approve and send**. Rejection frees the receipt for a new request.

Keep SAFIA_PAYOUTS_ENABLED unset during setup. Finance must independently verify ownership and the recipient details before setting SAFIA_VERIFIED_PAYOUT on the production server to one of `till:<number>`, `paybill:<shortcode>:<account>` or `mobile:2547XXXXXXXX`. Confirm the Daraja product, source account, limits, initiator credentials, authenticated callback URLs and result fields with the provider before enabling transfers. Set SAFIA_PAYOUTS_ENABLED=true only after sign-off. Changing the recipient invalidates outstanding approvals. Reject and recreate those requests.

A matched success debits 1106 Safia M-Pesa settlements and credits 1105 once. A confirmed payout can retry Bookkeeper posting without sending funds. For sending or review items, compare the request ID with the provider statement and escalate missing, failed or inconsistent results to finance. Funds remain reserved until a matched success. Never repeat the transfer manually or infer success from the initial acknowledgment.
