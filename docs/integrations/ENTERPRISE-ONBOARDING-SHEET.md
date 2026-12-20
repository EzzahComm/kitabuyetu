# Enterprise onboarding tracker

This optional integration sends newly activated programme memberships to one
Google Sheet. It is disabled by default. Application acceptance and invitation
acceptance share the membership activation path. It does not export ordinary
organization-to-group link approvals or backfill memberships activated before
it was enabled.

## Before enabling

1. Identify the Kitabu Yetu `members.id` for the intended tracker owner. Only
   active organizations where that person has an active `organization_members`
   row with `org_role = 'lead'` are eligible. An active platform `super_admin`
   is eligible for all active organizations. Confirm that this scope reflects
   the owner's intended access before enabling the export.
2. In Google Cloud project `kitabu-yetu-operations` (number `376376326584`),
   enable the Sheets API and create the keyless service account
   `onboarding-tracker@kitabu-yetu-operations.iam.gserviceaccount.com` with no
   project roles. Create the `vercel-production` Workload Identity Pool and
   `vercel-kitabu-yetu-production` OIDC provider with issuer
   `https://oidc.vercel.com/ezzahcomm-kitabu-yetu`, default audience, mapping
   `google.subject=assertion.sub`, and condition
   `assertion.sub == 'owner:ezzahcomm-kitabu-yetu:project:kitabuyetu:environment:production'`.
   Grant only that subject Workload Identity User on the service account.
   Enable Vercel OIDC in team issuer mode. No service account key is needed.
   Share only the intended tracker with that account as an editor. Confirm
   applicable Google quotas; free usage is not unlimited.
3. Use the sheet tab `Onboarding` with the existing headers A:F: Membership ID,
   Programme ID, Group ID, Group name, Activated at, Source. G:J remain
   independently maintained by staff. Restrict tracker access appropriately.
4. Set server-side environment variables in the deployed worker:
   `ONBOARDING_SHEET_OWNER_MEMBER_ID`, `ONBOARDING_SHEET_ID`,
   `ONBOARDING_SHEET_SERVICE_ACCOUNT_EMAIL`,
   `ONBOARDING_SHEET_GCP_PROJECT_NUMBER=376376326584`,
   `ONBOARDING_SHEET_GCP_POOL_ID=vercel-production`,
   `ONBOARDING_SHEET_GCP_PROVIDER_ID=vercel-kitabu-yetu-production`,
   and finally `ONBOARDING_SHEET_ENABLED=true`. Keep the flag false until all
   values, sheet access, worker scheduling and the deployment are verified.
5. After deployment, enqueue one `enterprise_onboarding_sheet` job with
   `{"healthCheck":true}`. The worker verifies Google token exchange and reads
   the `Onboarding` header without writing a row. In staging, test accepted
   applications and invitations, retries and revoked lead access using a
   separate spreadsheet and service account. Inspect the job queue and verify
   a harmless test row before enabling production for regular enrollment.

The queue retries transient errors. The worker checks current super-admin or
organization lead access and an active membership before each export, serializes its own
writes per spreadsheet, and checks column A for the membership ID before
appending. A remote timeout can leave delivery uncertain; check the tracker
before manually retrying. Human edits or other integrations that write to the
same sheet are outside that lock. Revoking access prevents future exports; it
does not remove data already copied into the sheet. Review access to the sheet
when the owner's organization permissions change.

The export writes only A:F, uses raw values, and does not send member contact,
loan or payment data. Once enabled, monitor permanently failed queue jobs and
replay after correcting configuration; the existing queue has bounded retries.
For older records, plan a separately reviewed, access-scoped backfill.
