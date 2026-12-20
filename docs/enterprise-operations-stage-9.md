# Stage 9 · Enterprise operations

Open **Enterprise operations** in the back office at /admin/operations. Requires migrations through 244. No new migration or provider call is needed. Only active CEOs and super administrators can read the report. The API rechecks the role against the database and returns aggregate values with private, no-store caching. The page refreshes every minute and hides cached results after an error.

## Reading the report

- Current setup completion and risk cover active organisations with active subscriptions. No assessment counts toward the denominator. Assessments over 36 hours old are flagged. Trials exclude organisations with paid coverage still in force.
- Select 7, 30 or 90 rolling days for M-Pesa receipts, settled invoices and WhatsApp lifecycle messages. Partial receipts count on receipt date. Settled invoices count on settlement date. Review and overdue counts are current, mutually exclusive and include historic enterprise invoices. Reconcile with provider statements before financial sign-off.
- WhatsApp uses the current delivery status of messages created during the period. Read messages are also counted as delivered. The dashboard excludes tenant-funded messaging.
- Social review, approved and sending counts are current. Accepted and exported records are grouped by approval date. Verify publication in Metricool. An attempted Zapier send still awaiting confirmation after ten minutes needs investigation before any replay.
- ClickUp and Slack activity reflects lifecycle event processing. A flag or processed event does not prove provider connectivity. A reservation without confirmation after ten minutes warrants reconciliation against the provider before retrying.
- Sheets refresh timestamps require a matching successful job log. Disabled runs do not count. Successful logs normally expire after seven days. Enabled books without a refresh within 30 minutes warrant investigation.
- Failed jobs cover lifecycle automation only, capped at 30 days by queue retention. Check Monitoring and the relevant stage recovery guide. No job payloads, raw provider errors, message bodies or customer identifiers are returned.

## Preview checks

Use synthetic records in an isolated database. Verify both permitted roles, revoked access, empty results, range changes, missing health, review exceptions and failed jobs. Test desktop and mobile layouts with the actual preview session before rollout.
