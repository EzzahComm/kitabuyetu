# Stage 8 · Editorial review

Keep KY_SOCIAL_ENABLED and KY_SOCIAL_HANDOFF_ENABLED false until the relevant environment has been approved. Use a disposable preview database through migration 244, a separate Sanity dataset and test-only external destinations. Never use production secrets in untrusted previews.

## Intake

Configure an additional Sanity webhook for create and update events on published posts. Leave the existing cache revalidation hook in place. Use POST /api/v1/webhooks/social with a unique KY_SOCIAL_SANITY_SECRET and the projection `{_id,_type,_rev}`. Exclude drafts and releases. Filter for `_type == "post" && defined(publishedAt) && publishedAt <= now()`. The signed raw body must arrive within five minutes. Duplicate document revisions share one source. Scheduled posts need an event when actually published.

Set NEXT_PUBLIC_SANITY_PROJECT_ID and NEXT_PUBLIC_SANITY_DATASET for public reads. Set KY_SOCIAL_OPENAI_KEY and KY_SOCIAL_MODEL server-side. When enabled, the worker checks the published revision without the CDN and sends only the public title, excerpt and slug to OpenAI. No tenant or subscriber data is included. Model output is untrusted. The worker requires four captions and saves them together before queuing notifications.

## Review

Set CLICKUP_MARKETING_LIST to the private Marketing list and KY_SLACK_MARKETING_CHANNEL to an internal private channel. Enable the corresponding Stage 5 and 6 flags only after access review. ClickUp receives review text and the draft ID. Slack receives a short review notice. Neither can approve publication.

In /admin/marketing/social a current super administrator or CEO checks the source, caption, audience, claims, rights and media before approving each channel individually. Edits create new records and require another reviewer. Instagram requires a Sanity media URL and YouTube requires an MP4. Use assets from the configured project and dataset. Verify format and size against the target account. The public resource links use www.kitabuyetu.co.ke. Stale or unpublished sources fail verification. Reject stale pending drafts and review the new revision.

## Release and recovery

Approval alone sends nothing. Choose one route for an approved version.

- Export CSV downloads one generic record for manual review and mapping to the current Metricool import template. Spreadsheet formula prefixes are escaped. Export consumes the release, so retain the file.
- For the optional Zapier route, configure a private Catch Hook URL as KY_SOCIAL_ZAPIER_HOOK. Configure a downstream deduplication check on id, then route channel, copy, resource and media to the correct Kitabu Yetu brand in Metricool. Use only actions supported by the connected plan. Stop unsupported routes for manual handling. Verify with a test destination before enabling KY_SOCIAL_HANDOFF_ENABLED. An administrator must explicitly confirm the handoff.

The accepted state indicates a successful HTTP response from the hook. Verify scheduling and publication separately in Metricool. No Zap or Metricool account is provisioned by the application. Monitor social_editorial jobs by step and ID. A sending row with attempted_at set blocks further POST attempts after a crash or timeout. Reconcile against Zap history and Metricool before any manual correction. Never replay an uncertain send. Disable both flags to stop new processing. Review outstanding queue entries before restarting. Existing downstream schedules require separate cancellation.
