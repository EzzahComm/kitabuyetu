# Stage 7 · Google Sheets preview

The app is the source of truth. Every quarter hour the Nairobi scheduler enqueues three independent sheets_sync jobs. Queue deduplication coalesces pending work per book. Each job rebuilds a deterministic snapshot and writes it in one atomic Sheets batch. No import path exists. This also covers customers created while exports were disabled. No new database migration is required.

| Environment variable   | Dedicated tab        | Owned data                                                            |
| ---------------------- | -------------------- | --------------------------------------------------------------------- |
| KY_SHEETS_SUCCESS_ID   | Customer Success     | A2:G, active subscribed organisations and latest health               |
| KY_SHEETS_FINANCE_ID   | Management & Finance | A2:F, active subscriptions, coverage dates and invoice counts         |
| KY_SHEETS_MARKETING_ID | Marketing            | A2:D, outreach counts by approval, eligibility and latest reply class |

Use the raw spreadsheet IDs from the three separate preview files. Keep row 1 intact. Never point at an existing manual tracker. The sync replaces all values in owned columns below the header, including obsolete rows. Keep notes on separate tabs and join by organisation ID. Dates are UTC. Names are written as literal strings. No phone numbers, message bodies or transaction references are exported. Missing health is blank. Marketing reflects outreach only until publishing data becomes available.

## Provisioning

1. Use a Google Cloud administrator authorised for the intended organisation. Confirm the project parent and availability of the proposed ID. Set KY_GOOGLE_PROJECT if another ID is needed. The script creates a standalone project with the caller's default parent. For a required folder, create the dedicated project there first, review its IAM and set KY_REUSE_REVIEWED_PROJECT=true. Use the same flag to resume after partial creation. Do not reuse an unrelated project.
2. Confirm team-scoped Vercel OIDC, team slug KY_VERCEL_TEAM, project slug KY_VERCEL_PROJECT and immutable KY_VERCEL_PROJECT_ID. Only trusted preview deployments should have access. The provider trusts the preview environment across branches of that project. Use a separate preview project if untrusted code can deploy there. Keep real customer data out of these workbooks.
3. Run `bash scripts/ops/sheets-cloud.sh` for the offline plan. In the approved account run `bash scripts/ops/sheets-cloud.sh --apply`. This enables Sheets and identity APIs and grants workload identity impersonation for the preview subject. No JSON keys, Drive scope or project editor grants are needed. The runtime exchanges Vercel OIDC for a short-lived Sheets token.
4. Verify the resulting service account in IAM before granting editor access to the three files individually. Keep general access restricted and limit viewers by role. Disable editor resharing. Review permissions separately since the runtime cannot inspect Drive sharing. Configure the two emitted identity variables and the three file IDs as server-only preview variables.
5. Start with synthetic records in an isolated preview database. Set PLATFORM_SHEETS_ENABLED=true only for an approved preview test. Verify the three headers, a repeat run, an inactive organisation and an aggregate count. Never enable on production with these credentials.

## Monitoring and recovery

Inspect the existing job queue for sheets_sync by payload book, status and attempts. Failures report a stage without credentials or source rows. Check identity restrictions, sharing, exact tab names and header order before retrying. Each job reads current data on retry. Over 5,000 rows fails before writing, preserving the previous snapshot. Disable PLATFORM_SHEETS_ENABLED and revoke file access to stop exports. Previously exported values remain until separately removed by the owner.
