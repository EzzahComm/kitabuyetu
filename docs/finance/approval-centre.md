# Approval Centre pilot

[FIN-20261216-01](approvals/FIN-20261216-01.md) has two independent finance reviews. Follow the [correction procedure](correction-procedure.md). No decision here can execute a correction. The request binds the documented snapshot, without querying live payment records. Recheck the underlying evidence separately. The pilot relies on backoffice authentication and existing MFA. It records a reference to a restricted signed record and does not verify external signatures.

## 1. Isolated rehearsal

Apply migration 244 after 243 on disposable PostgreSQL. Use the existing integration test configuration and run `npm run test:integration -- 'finance-reviews|finance-correction-rehearsal'`. This resets test data. Never point it at a hosted database.

## 2. Backoffice review

For local use set `FINANCE_REVIEW_PILOT=enabled` on the server and `NEXT_PUBLIC_FINANCE_REVIEW_PILOT=enabled` at build time for navigation. Assign distinct existing, active super-admin member UUIDs using these server variables for each batch.

| Batch | Preparer                | Finance reviewer           |
| ----- | ----------------------- | -------------------------- |
| A     | FIN_20261216_01_A_MAKER | FIN_20261216_01_A_REVIEWER |
| B     | FIN_20261216_01_B_MAKER | FIN_20261216_01_B_REVIEWER |

Verify the actual finance mandate and affected group officers separately. Never grant platform privileges just to join this pilot. Missing or identical assignments hide that batch. Sign in at `/admin-login`, then open **Risk & Compliance → Approval Centre**. Compare the case fingerprint and proposed effects against the restricted evidence. The preparer submits a reference. A distinct reviewer records a signed decision reference and confirms approval or rejection. Keep personal and payment data out of references. Refresh to see history. A changed submission scope blocks review. For a rejection or changed evidence create a fresh request ID and reviewed configuration. Never edit a recorded event.

## 3. Node-RED

Use an isolated persistent runtime with a private TLS ingress, small request limit and restricted editor. Import [the flow](../../integrations/finance/node-red.json). Merge these settings into the dedicated Node-RED settings file, adjusting the absolute path.

```js
functionGlobalContext: { financeRelay: require('/opt/kitabuyetu/scripts/ops/finance/relay.cjs') },
contextStorage: { default: { module: 'localfilesystem' } },
```

Provide a dedicated random secret of at least 32 bytes as `FINANCE_NOTICE_SECRET` to both the worker and Node-RED. Set `FINANCE_ZAPIER_HOOK` on Node-RED only. The receiver checks HMAC-SHA256 over timestamp in milliseconds, a dot and the exact payload string. Keep clocks synchronized within five minutes. Node-RED needs no application or database credentials.

Run `npx tsx scripts/ops/finance-notices.ts` every five minutes on a separate worker only after authorization. Set `FINANCE_RELAY=enabled`, `FINANCE_NODE_RED_URL` to the HTTPS endpoint ending in `/finance/notices` and `FINANCE_RELAY_DATABASE_URL` to a dedicated direct session connection. Grant only schema usage, SELECT on finance_reviews.notices and SELECT and INSERT on finance_reviews.deliveries in that schema. Use no tenant, owner or service-role secrets. Disable the scheduler first to pause delivery.

Only the latest due notice is sent. A decision suppresses pending reminders. Failed sends exit nonzero and retry on the next run. Monitor failures. HTTP 204 confirms webhook acceptance, with downstream delivery checked separately in Zap history. Delivery is at least once. A crash before persistence can repeat a notification.

## 4. Zapier

1. Create a disabled Webhooks by Zapier Catch Hook. Protect its URL as a secret. Use synthetic data for mapping.
2. Map `eventId`, `requestId`, `batch` and `kind` into [the JavaScript step](../../scripts/ops/finance/zapier.js). For example use `00000000-0000-4000-8000-000000000000-submit`, `FIN-20261216-01`, `A` and `submit`.
3. Check storage for the event ID and stop on a previously delivered notice. Use Paths for review and escalation. Map each batch to pre-approved private recipients. Send only the formatted subject, message and a fixed trusted link to `/admin/approvals`. Save the event ID after successful delivery. Monitor failed Zap runs separately.
4. Test with an isolated destination and approved recipients before enabling. Treat messages as prompts to check the current application state. Never accept replies, links or webhook calls as decisions. Keep the Zap disabled until external notification approval.
