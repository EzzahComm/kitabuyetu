# Stage 6 · Private Slack operations

Apply migration 243 in isolated preview before testing. Leave PLATFORM_SLACK_ENABLED and KY_SLACK_DIGESTS false outside an approved environment. Disabled destinations capture no history. The existing ClickUp support events remain ClickUp-only.

## Access and routing

Use a dedicated Slack bot in EZZAHCOMM ENTERPRISES (T0B5VQL6ETV) with groups:read and chat:write. Keep KY_SLACK_BOT_TOKEN server-side. Invite it to separate private, unshared channels with reviewed internal memberships. Configure C-prefixed channel IDs, not names. Use separate preview channels with synthetic data. The worker checks auth.test and conversations.info before posting. Restrict bot membership to approved channels and review guests and permissions regularly.

| Variable                    | Intended audience | Notifications                                         |
| --------------------------- | ----------------- | ----------------------------------------------------- |
| KY_SLACK_SUCCESS_CHANNEL    | Customer success  | Trial start, completed onboarding and follow-up due   |
| KY_SLACK_FINANCE_CHANNEL    | Finance           | Settlement or settlement requiring review             |
| KY_SLACK_MANAGEMENT_CHANNEL | Management        | At risk and Critical health changes, optional digests |

Alerts identify an organisation by ID. Look it up in the authorised back office. Do not paste customer data into Slack. No Slack action changes customer records. Enable CUSTOMER_HEALTH_ENABLED for health updates. Health alerts ignore superseded revisions.

## Schedule and verification

Enable PLATFORM_SLACK_ENABLED only after verifying access. KY_SLACK_DIGESTS enables daily summaries and Monday weekly reports starting at 08:00 Africa/Nairobi. The scheduler retries scheduling during that hour. Counts span the preceding complete local day or seven days. Risk and review counts use the latest stored state when the job runs. Health refresh also starts at 08:00, so the report may precede that refresh.

Test a synthetic trial, a health change and a settlement in isolation. Confirm recipients, inspect job status and verify that replay does not duplicate posts. Disable PLATFORM_SLACK_ENABLED to stop future sends. Check pending jobs before enabling again.

## Recovery

The receipt key is the delivery UUID or daily/weekly plus a colon and the local report date. A successful post records Slack's timestamp. Explicit rejections release reservations for queue retries. Unknown POST outcomes stay reserved to prevent duplicates. Inspect rows with null slack_ts after workers settle. Verify the channel and posting time with an authorised operator. Record the confirmed timestamp if delivered. Only remove an unresolved reservation after verifying absence and stopping concurrent workers. Requeue the original payload. Never log tokens, raw API responses or customer messages.
