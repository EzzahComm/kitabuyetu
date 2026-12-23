# Reviewing external grants and jobs

In **Admin → Ecosystem → Opportunities**, use **Partner offers** for the existing partner workflow. **Sources** and **Review queue** handle external opportunities. The same Marketplace administrator permissions apply to all three tabs.

**Approve** keeps a notice private. **Approve and publish** makes the reviewed version public. Saving an RSS or API address does not start a fetch, send content to AI, or publish anything.

## Register a source

1. Verify the issuer and terms independently. Enter the official notice base URL and application base URL. Include the employer or funder path on shared portals so a different tenant cannot match. Do not store credentials or applicant details.
2. Record the permission, its scope and a reference. Enable intake only once the source is cleared. A paused source can be saved for later.
3. Editing a source changes its version. Pausing and re-enabling a source never restores a previous approval automatically. Recheck affected notices before approving again.

## Review a listing

1. Select **Review queue → Add listing**. Use the issuer’s stable reference, original URL and a short original summary. Convert the exact deadline to East Africa Time. Leave unknown fields empty.
2. Check who may apply. A project operating in Kenya can still exclude Kenyan applicants. For a grant, record whether informal groups can apply directly or need a registered partner. For a job, check the employer’s hiring location and work authorisation requirements.
3. Inspect the original notice and destination. Look for relevant amendments, personal contact addresses, fee requests and redirects. The automatic flags are prompts for investigation. They cannot verify an issuer or guarantee eligibility.
4. Select **Edit and recheck** to correct a listing. **Approve** requires an active, unchanged source, an open deadline or a verified undated job form, complete fields, no outstanding flags and the reviewer’s confirmation. Record a reason to reject or reopen a decision. Rejected listings must be reopened before editing.
5. Filter by status or source. The queue shows the latest ten actions per listing. A conflicting edit returns HTTP 409 and refreshes the data.

## Publish and withdraw

1. Search the review queue and partner offers for the official notice first. Update the existing record when the source has changed. The importer deduplicates canonical notice URLs.
2. Only select **Publish** if the source permits public reuse. Check the title, issuer, location, audience, summary and both URLs for confidential information. For a job, add the department and employment type only when the employer states them.
3. Choose **Approve and publish**. Check the external job on `/jobs` or the grant on `/opportunities`. The detail page identifies the issuer, original source, review time, deadline in Nairobi time and application destination. Only Kitabu Yetu jobs use Careers applications.
4. Reopen a published decision with a reason to withdraw it. Correct and approve the new version to publish again. A changed or paused source, new feed revision or elapsed deadline also removes the notice. A previous private approval must be reopened before it can be published.

### Labels and ownership

- Use Partner offers for informational listings. **Upcoming · Applications have not opened** and **Application status unverified** point to the official notice and disable applications. Only verified Greenhouse jobs with matching official notice and application URLs may display **Closing date not specified**. Confirm the issuer gives no deadline. The hourly sync checks the form and withdraws closed jobs for fresh review. After three hours without confirmation, public pages hide the job until checks succeed. Grants still require a deadline.
- **Funding watch** uses the existing Resources article. It tells readers to check the official source for application dates. It is separate from grants accepting applications.
- Sanity Community events and Store products retain their original detail pages, registration status, stock and checkout settings. Manage them once in Studio. Use the existing job schema for Kitabu Yetu vacancies only.

## Deployment and verification

Apply migrations 250, 257, 258 and `20261223000100_259_opportunity_publication.sql` in order before deploying the review and publication code. Migration 259 records publication on the immutable approval. Existing approvals default to private. No new environment variables or service keys are needed.

The staff API is under `/api/admin/ecosystem/opportunities/{sources,imports}`. Source and listing writes are transactional and versioned. Each action records the editor and a private snapshot. Use the queue view’s effective status when evaluating a listing. The raw decision alone does not account for expiry, paused sources or policy changes.

Run the opportunity-review unit and integration tests against a disposable database. Run the app-tenant isolation tests after provisioning the restricted CI role. Check that a staged or approved listing stays out of public offers and that editing the source invalidates the approval.

## Scheduled feed pilot

The existing job queue can poll one approved RSS 2 or Atom source at the top of each hour in Nairobi. Register it as an RSS source, record permission to ingest it, and enable it in Sources. Set these server-side variables on staging:

- `OPPORTUNITY_FEED_ENABLED=true`
- `OPPORTUNITY_FEED_URL` to the exact HTTPS endpoint registered in Sources
- `OPPORTUNITY_FEED_KIND` to `job` or `grant`

Apply migration 257 before enabling the job. Use an issuer-operated endpoint approved by the deployment operator. The job uses one exact URL and rejects redirects, oversized responses and XML document types. A successful run reports counts in the existing job logs. An error follows the queue's retry and failure behavior.

Entries are identified by their canonical notice URLs. The pilot imports titles and explicit timezone-qualified `closingDate` values when supplied. Other deadlines and application details need editor review. Unchanged items and manually staged or rejected listings are left alone. Changed feed facts require a new review. Publications and Careers applications use their existing workflows.

Disable the environment switch to stop scheduled intake. No feed is configured by default.

### Greenhouse jobs pilot

For an employer's public Greenhouse board, register the source as API and set
`OPPORTUNITY_FEED_FORMAT=greenhouse` and `OPPORTUNITY_FEED_KIND=job`. Use the
exact `https://boards-api.greenhouse.io/v1/boards/<board>/jobs` endpoint and
the employer's official posting path as the notice and application base. The
pilot admits entries whose location explicitly lists Kenya or Nairobi. It
imports titles and official links for private review. The feed does not
establish applicant eligibility, closing dates or republication permission.
Remove the format variable when switching back to RSS or Atom.

GiveDirectly links to its Greenhouse board from its Careers page. A local run
with its public jobs endpoint staged two Kenya-listed notices and a second run
created no duplicates. Confirm source permissions before enabling shared
staging. Both the review migration (250) and the importer migration (257) must
be present before enabling the scheduled worker.

### Date-only vacancies and concurrent intake

Apply migration 260 before updating the app. When an issuer gives only a closing date, use 00:00 Nairobi on that date as the internal retirement time and select the date-only checkbox during publication. Readers see the date and “time unspecified”. Use the exact converted time when one is available. Missing dates still block approval.

The primary RSS or Atom feed and the fixed One Acre Fund Greenhouse endpoint can run in the same hourly job. Enable the API source in Sources with the exact endpoint `https://boards-api.greenhouse.io/v1/boards/oneacrefund/jobs` and notice and application base `https://oneacrefund.org/vacancies`. Pausing this secondary source leaves the primary feed running. Importing never publishes a new vacancy. A removed Greenhouse job returns to review. Missing items on paginated RSS feeds do not imply withdrawal.
