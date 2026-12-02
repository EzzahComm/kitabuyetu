# Kitabu Yetu email strategy

Use the configured sender for platform mail. Route replies to the team responsible for the message through the department directory.

| Email                     | When to send                                                         | What to include                                                                                  | Replies           |
| ------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------- |
| Group signup verification | After a registration or a requested resend                           | Group name, verification link and expiry                                                         | Support           |
| Verification code         | After a user requests a code                                         | Code in the message body, expiry and the page where it belongs                                   | Support           |
| Account welcome           | Once the account is ready for sign-in                                | Group name, sign-in link and any first sign-in instructions required by the current account flow | Support           |
| Invoice                   | After an invoice is issued, including a recurring invoice            | Invoice number, amount due, due date, and the matching M-Pesa Paybill account reference          | Billing           |
| Overdue reminder          | When an outstanding balance reaches the configured reminder stage    | Invoice number, outstanding balance and payment instructions                                     | Billing           |
| Payment receipt           | After a payment is recorded                                          | Receipt and invoice numbers, payment date, amount and method                                     | Billing           |
| Quotation                 | After billing approves a proposal and is ready to send it            | Quotation number, service summary, quoted KES total and validity date                            | Billing           |
| Newsletter                | After an admin previews and approves a digest for active subscribers | One clear topic, one main link and a per-recipient unsubscribe link                              | Configured sender |
| Group weekly summary      | After the scheduled weekly run                                       | Group name, reporting date and a link to Group Reports                                           | Configured sender |
| Organisation report ready | After a scheduled export completes                                   | Organisation name, report type and an authenticated export link                                  | Configured sender |

In Billing Operations, super admins can issue a quotation and optionally link it to a group or organization. Billing document history lets staff search quotations, invoices and receipts and email a PDF copy. Group billing managers and enterprise clients can request copies from their own billing history. Unlinked quotations remain available to platform finance staff, and external recipients receive their PDF by email. Quotation, invoice and receipt emails require a branded PDF. Recurring group invoices and enterprise subscription invoices use the same A4 design, and confirmed invoice payments queue a receipt. A renderer failure leaves the document unsent for retry. The PDF uses the billing record’s recipient, line items and amounts. Quotation rates are entered in KES and the total is before tax.

Keep newsletter subscriptions separate from account and billing notifications. Preview each draft, verify its links and current product claims, and send only to active subscribers. The digest sender checks the subscription again when claiming each queued delivery. A recipient who opted out after launch is skipped and counted in the existing failed-delivery total with an explanatory reason.

Before releasing template changes, preview each message with representative data. For a live smoke test, use addresses you control, confirm sender and reply routing, open invoice and receipt attachments, and verify newsletter unsubscribe before approving a real audience send.

Group officers view financial reports under Group Dashboard → Reports. Enterprise users view enrolment under Programs → [Programme] → Reports and portfolio financial results under Enterprise → Reports. Scheduled export links require an authorised organisation session. An external recipient without that access needs an approved sharing arrangement.
