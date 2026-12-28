# WhatsApp approvals for group payments

**Release status** — Opt-in pilot. Keep live flags off until isolated Daraja, Meta, Zapier, Slack and ClickUp acceptance is complete. Migrations 245–248 follow the enterprise release through migration 244. Apply them in order before starting the application. No groups are enrolled automatically.

## What officers do

1. Start a payment in Kitabu Yetu. Funds stay reserved pending approval. For B2B, select PayBill, Buy Goods for a till, or a verified B2C account top-up in Treasury.
2. The chairperson and treasurer each receive an in-app notice. Each opens **Treasury** or **Payouts** in their own account. Check the group, environment, amount, gross, command, recipient and reference. Check the purpose against the original request. The gross is the requested principal for ordinary payments. Campaign withdrawals show gross and net. Provider fees can be additional.
3. Each chooses **Review in WhatsApp** and sends the unedited prefilled message from their own registered Kenyan number to the verified Kitabu Yetu WhatsApp number. Opening WhatsApp does not send anything. Do not forward the message, share the code or enter a PIN. An unsolicited instruction or a plain “yes” cannot approve a payment.
4. The link lasts 10 minutes. Reopening replaces an unused link for that office. Both valid confirmations must occur within 30 minutes. Return to Kitabu Yetu to check confirmation status. For a mistake, reject the original pending request in Kitabu Yetu and submit a new one. No approval or payout is possible from a Slack reaction or ClickUp status.
5. A requester who holds one of these offices confirms their own intent. A distinct officer must act as checker. Both officers must still be active and authorized when the second confirmation arrives. The server checks both membership and session versions, numbers and current permissions.

| Request                                 | What happens after both confirmations                                                                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member M-Pesa payout                    | Awaits Kitabu Yetu sign-off. The [member pilot](MEMBER_DISBURSEMENTS.md) applies a separate group list, KES 100 minimum, registered phone and sender balance check.          |
| Loan or other eligible B2C disbursement | The existing disbursement service claims the payment once. Even small payments wait for both officers. The member pilot blocks ad hoc phone payouts for its enrolled groups. |
| PayBill, till or bank settlement        | The server submits the approved amount and destination through the existing treasury dispatchers. Bank details must still match at release.                                  |

New B2C phone vendor payments below KES 10,000 use chairperson confirmation in Treasury. Existing WhatsApp requests retain their original authorization checks.
| B2C account top-up over B2B | Requires a mapped receiver shortcode, reference and active, dedicated asset account. Finance must verify ownership and accounting before mapping. |
| Campaign withdrawal to phone, PayBill or till | The secretary’s participation and Kitabu Yetu sign-off remain mandatory. The initiator’s office counts under the existing three-office rule. |

The pilot covers new group-funded requests in these flows. Platform-funded payments to groups, inbound collections and reversals are outside this enrollment. Existing open requests retain their original controls. Review and clear them before enrollment. The member payout minimum and pre-dispatch float check are specific to that pilot. Verify backing and limits separately for other flows.

## Isolated setup

- Use a separate database, Redis namespace, deployment and sandbox-only Safaricom app. Do not run test reset scripts against shared preview or production. The server must have `MPESA_ENV=sandbox`, credentials, `MPESA_SHORTCODE` for B2B, `MPESA_B2C_SHORTCODE`, initiator credentials, `MPESA_CALLBACK_TOKEN` and a reachable HTTPS `MPESA_CALLBACK_BASE_URL`. Use the approved v1 B2C and B2B routes. Leave `MPESA_B2C_API_VERSION` unset or set it to `v1`. The member pilot always uses v1.
- Configure `/api/v1/webhooks/whatsapp` for the test WABA. Set `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_BUSINESS_ID`, `WHATSAPP_APP_SECRET` and `WHATSAPP_PHONE_ID`. Set `COMMUNICATION_TEST_SENDER_ID` to that test phone ID. Set `WHATSAPP_PAYMENTS_NUMBER` to its actual WhatsApp international digits without a plus sign. Verify the number independently before inviting officers. Set `WHATSAPP_INBOUND_ENABLED=true` and `WHATSAPP_PAYMENTS_ENABLED=true`. Keep both live payment flags off. The flow uses officer-initiated WhatsApp messages and requires no outbound WhatsApp template.
- Use a synthetic group with a current subscription, the correct modules and distinct active officers. A trusted platform operator can bind the group UUID as `$1` in the following statement on the isolated database. Users cannot enroll themselves.

```sql
INSERT INTO private.wa_payment_groups (group_id, environment, enabled)
VALUES ($1, 'sandbox', true);
```

- Top-ups remain unavailable until finance sets `topup_shortcode`, `topup_reference` and `topup_asset_code` on this row. Select an asset separate from cash accounts 1001 and 1002. Use whole KES and printable business references of at most 20 characters.
- `POST /api/v1/mpesa/b2b` now requires authentication, both `payments.disburse` and `treasury.manage`, and an `Idempotency-Key`. It creates a reserved Treasury request and returns its ID and status. Review new requests under Treasury vendor payments. The legacy B2B GET lists older direct transactions. Non-enrolled groups retain their existing Treasury approval path. The direct sender shortcut has been removed.
- Keep the existing five-minute `mpesa_replay_callbacks` worker running. It recovers committed approvals, provider evidence and operational events after interruptions. Reject and cancel paths remain available for pending requests.

## Zapier and internal delivery

The [private Zapier draft](https://zapier.com/workflow/01a28a30-8a21-77d3-9911-e24bc2b4480f) uses a Catch Hook and two Webhooks by Zapier POST steps. The [source snapshot](zapier/whatsapp-payment-approvals.ts.txt) contains no tokens. The production origin follows the repository application URL. Verify the canonical non-redirecting host before publication. The sandbox origin is deliberately empty until a separate test deployment exists. Pin it to the verified deployment in the sandbox draft. Never use a URL from an event. Keep sandbox and production workflows and keys separate.

1. Configure the private [ClickUp space](enterprise-clickup-stage-5.md) and [Slack bot](enterprise-slack-stage-6.md) using their existing server-side credentials. Set `CLICKUP_FINANCE_LIST` to the reviewed **Finance & Operations** list and `KY_SLACK_FINANCE_CHANNEL` to the reviewed private, unshared Finance channel. Check membership, guests and list sharing. The existing integrations validate workspace and destination before posting. Use verified test destinations during acceptance. Enabling `PLATFORM_CLICKUP_ENABLED` and `PLATFORM_SLACK_ENABLED` also affects their existing enterprise integrations. Review pending jobs first.
2. Generate a dedicated random `WHATSAPP_PAYMENTS_OPERATIONS_KEY` of at least 32 bytes in the server secret store. Configure the sandbox Catch Hook as `WHATSAPP_PAYMENTS_ZAPIER_HOOK` only after publishing and verifying its trigger in isolation. Keep that URL confidential. Direct connections to Slack and ClickUp in Zapier are unnecessary for this design.
3. The outbox sends a random reference, UUID, environment, rail, kind and stage with two 15-minute delivery proofs. These proofs can only request a specific operations delivery. Never include names, account numbers, phone numbers, amounts, challenge messages, app credentials or Daraja receipts. Limit access to Zapier run history.
4. Each step POSTs only `event_id`, `destination`, `expires` and its own `proof` to `/api/v1/webhooks/payment-operations`. Kitabu Yetu verifies it, reloads the event, skips obsolete requests, updates the ClickUp task keyed by reference and posts a Slack alert keyed by event ID. Alert stages are requested, authorized and cancelled. Authorized means both WhatsApp confirmations were received. Only the payment ledger and provider evidence establish completion.
5. Catch Hook acceptance marks `delivered_at` on the outbox. Verify downstream delivery separately in Zapier history, `platform_clickup_tasks` and `platform_slack_receipts`. After an ambiguous send, inspect those records and the destination before replaying an operations event. Expired proofs need a fresh dispatch of that event after review. Never repeat a payment to retry a notification.

## Acceptance and recovery

Run the isolated PostgreSQL suites in `__tests__/integration/whatsapp-payments.test.ts` and `member-payouts.test.ts`. For hosted acceptance, use two controlled Meta test phones and synthetic recipients. Verify invalid signature, wrong number, edited amount, duplicate, expired code, revoked officer, disabled group, wrong group, changed bank details and attempts to approve on the web. Confirm two distinct audit entries and a single Daraja submission. Exercise each intended command and verify actual sender entitlements, response IDs, fees, receipt, destination, ledger, reservation release, duplicate callbacks and timeout handling. Test the member Transaction Status query. Verify one task and one alert per applicable event in approved test destinations. Record redacted evidence.

For vendor, settlement and campaign payments, missing acknowledgements and timeouts retain funds. A matched success requires a receipt and amount. New dispatches save both conversation IDs. A missing identifier, conflicting information or a lost acknowledgement with no matched record requires a provider trace. Old in-flight rows may have only an originator ID. The recovery worker can reapply matching private evidence after a journal failure. Avoid manual resubmission until Safaricom establishes the outcome. Use the dedicated member reconciliation procedure for member payouts.

To pause, disable the group row and the payment flags. An enrolled, paused group cannot fall back to single approval. Already submitted transfers can still settle. Preserve callback processing and reconcile pending funds before resuming. Review queued approvals before re-enabling. Never delete audit evidence or change a sandbox enrollment into production.

Production requires independent live credentials and group enrollment, `VERCEL_ENV=production`, `MPESA_ENV=production`, a verified `COMMUNICATION_APPROVED_SENDER_ID` distinct from the test sender, and `WHATSAPP_PAYMENTS_LIVE_ENABLED=true`. Member payouts also need the production member pilot switch and allowlist. Leave production off until the acceptance record is complete.
