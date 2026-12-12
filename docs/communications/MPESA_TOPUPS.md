# M-Pesa top-ups

Use **Communications → Top up with M-Pesa**. Enter whole KES and a Kenyan mobile number, review the masked number and explicitly request a prompt. No renewal, automatic retry, PIN collection or activation fee. The launch minimum is KES 100. The default local maximum is KES 5,000. Verify limits against the shortcode contract before enabling.

`communication_topup` is a dedicated purpose on `communications.topups`. Group payments require a group and enter allocation. An organization may have no group. The new purpose follows the enterprise attempt pattern, avoiding contribution, invoice and SMS allocation. Each attempt commits before the existing Daraja client submits once with a callback correlation parameter. One outstanding attempt per wallet and phone and a ten-minute rate limit prevent repeated prompts. Preserve the request UUID across network retries.

The existing token-checked STK endpoint ignores client-provided correlation fields in the body. It saves the authenticated callback before acknowledging it. The existing replay worker can recover failed processing. A successful provider query must match checkout, merchant, result and environment. Require a single valid receipt, amount in whole KES and matching normalized phone. Lock the attempt and verify its ownership of both provider identifiers before posting the full liability credit. The receipt claim, state change and credit commit together. Duplicate delivery has no financial effect.

Cancellation (1032) and expiry (1037) are terminal without funding. An uncertain initiation or stale pending request enters review. A missing callback alone cannot prove a receipt. A super administrator may **Recheck payment** using provider query and the retained callback. Missing checkout, unresolved amount, masked phone or conflicting receipts require provider evidence. Never manufacture a callback or credit from an STK prompt. No automatic refund, disbursement or reversal API is called.

## Shared receipt and checkout protection

Migration 231 adds a private registry shared by group payments, inbound M-Pesa transactions, STK requests, enterprise invoices and communications top-ups. A unique database key arbitrates races between writers. Receipt comparisons ignore letter case and outer spaces. Checkout comparisons ignore outer spaces and preserve case. Exact duplicate records for the same owner can represent one collection across the existing tables. The original constraints continue to prevent duplicate payment rows. Reversal preserves ownership.

A conflicting wallet attempt goes to `reconciliation_required`. The disputed identifier stays in private evidence and cannot be used to fund the wallet. Automatic replays and manual rechecks cannot release that hold. Other collectors roll back on a shared key conflict with SQLSTATE `KY231`. Follow the [reconciliation procedure](RECONCILIATION_RUNBOOK.md).

## Closing a dispute

Migration 232 adds `closed_uncredited` as a terminal payment state. Only an independently approved review can move an uncredited case from `reconciliation_required` to this state. A returned proposal leaves the payment on hold. A completed closure preserves the original claim and all review history, clears the outstanding prompt restriction for that attempt and posts no money. Reusing the old request ID returns the existing outcome. The payer must explicitly initiate any new payment.

A matching replay of a disputed receipt has no effect. An unexpected successful callback after closure goes to the existing durable callback error and retry process. Treat changed receipt, amount, phone, checkout or merchant details as new evidence. The provider record and retained callback are required for further investigation.
