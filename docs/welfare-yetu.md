# Welfare Yetu pilot

Use **Products → Explore Welfare Yetu → Start a welfare group** or open `/register?product=welfare`.
For an existing account, use **Create another group → Kitabu Yetu → Welfare only**.
Both registration paths share Kitabu Yetu verification and group permissions.
Welfare-only groups can buy a dedicated Welfare Yetu subscription from
`/billing`. An active Kitabu Yetu plan already includes the welfare module
when the group has enabled it. No existing subscription is converted.

## Database rollout

Apply pending migrations in this order before upgrading the web app and workers.
Commit migration 270 before using the new product value.

| Migration | Effect                                                                                    |
| --------- | ----------------------------------------------------------------------------------------- |
| 268       | Creates schemes and keeps existing receipts and requests in General welfare               |
| 269       | Adds beneficiaries, monthly dues and officer decisions                                    |
| 270       | Adds the welfare_yetu subscription product                                                |
| 271       | Links collections, appeals, reminders and payout settlement                               |
| 272       | Adds welfare liability account 2102 to existing charts and seeds it for new groups        |
| 273       | Adds QR membership tokens, private claim images and versioned scheme constitutions        |
| 274       | Adds review windows, in-app claim and contribution notifications and duplicate protection |

Verify the production chart matches the account list in migration 272 before
replacing the seed function. This migration creates accounts without reposting
historical receipts. Reconcile opening balances before authorising payouts.

A group with exactly `['welfare']` as its workspace modules uses Welfare Yetu branding
and opens `/welfare` from the dashboard or member home after activation. This also
applies to previously created welfare-only groups. Additional financial modules require the full Kitabu Yetu subscription
and the corresponding workspace permissions. Existing requests, nominations and receipts stay with
the group. Ensure the welfare_module feature flag is enabled for pilot groups.

## Pilot checks

1. Register a test group, verify it and activate billing in staging. Check that
   both a member and a treasurer land on Welfare Yetu. Verify that the loans page
   and loans API are unavailable. Check a full workspace still opens its dashboard.
2. Allocate a provider-confirmed KES 1,000 test payment to welfare. Check the
   member sees the receipt and a different ordinary member cannot see it.
3. Submit two requests for KES 700 each. Have two other officers approve them
   concurrently. Exactly one should succeed. Verify KES 1,000 balance, KES 700
   reserved and KES 300 available. A requester must never review their own case.
4. Verify payout reconciliation in staging before using real money. Once the
   approved request is recorded as fully disbursed, expect KES 300 balance,
   KES 0 reserved and KES 300 available. Confirm duplicate provider notifications
   do not change totals. Manual payment recording stays disabled.
5. Check a group with historical commitments exceeding its balance displays
   the shortfall and cannot approve additional awards until funded.

## Multiple schemes

1. With welfare management permissions, open **Welfare → New scheme**. Create
   Medical with a KES 400 contribution minimum and a KES 800 per-request limit.
   The rules are fixed on creation. General welfare retains its original rules.
2. Unassigned PayBill receipts routed to welfare arrive in General welfare. In **Contribution history**,
   assign a linked KES 400 receipt to Medical. Confirm the member and amount first.
   Assignment is permanent and moves the entire receipt. This is an internal
   allocation, with no external money movement. Historical receipts lacking a
   payment link cannot be assigned.
3. Check that the General balance falls by KES 400, Medical rises by KES 400
   and the combined dashboard balance stays unchanged. Confirm the audit event.
4. Check the contributing member meets the minimum, while a member with no
   assigned receipts cannot apply. A request over KES 800 must fail. A KES 600
   request can be submitted but cannot be approved with only KES 400 available.
5. Verify another group's members cannot see or use the scheme. Check both
   the standalone workspace and the integrated module.

The eligibility threshold counts cumulative assigned receipts. An overdue balance does not automatically block applications. Direct STK payments use the selected scheme. Scheme rules are fixed at creation.

## Phase 3 pilot

Existing schemes retain one-officer approval and zero monthly dues. The new
settings are available when creating a scheme. Apply all pending migrations in staging
and deploy all application instances before enabling two-officer schemes.
Earlier application versions do not enforce the second decision.

### Beneficiaries

Use **My beneficiaries** to add names and relationships, then choose **Who needs
support?** when submitting a request. Each member manages their own register.
Officers with welfare management permission see the selected name and relationship
in review. Archiving removes the person from future selections while retaining
past request links. Check that a different member cannot submit the same ID.
The register is independent of Last Mile nominations and does not authorise a
payment to the person named.

### Monthly contributions

Set a monthly amount on a new scheme only if it applies to every active member.
The first full instalment falls due at the end of the later of the scheme creation
month and the member's joining month, using Nairobi time. There is no proration.
The report calculates dues on demand from the current membership and assigned
receipts. It does not reconstruct gaps in active status or initiate debits.
The dashboard shows advance amounts, outstanding dues including arrears and the
next monthly deadline. Officers can open **Member report** to view all active
members. Ordinary members receive only their own figures.

For a December start with KES 500 monthly dues and KES 700 paid, check that
February shows KES 300 overdue and KES 800 outstanding. With KES 2,000 paid,
February should show KES 500 in advance and the next deadline at the end of April.

### Two-officer approval

Choose **Two officers** only if two active officers with welfare management
permission will be available besides the applicant. For requests from officers,
this may require granting another eligible person the appropriate role.
The first officer recommends the full or a partial amount. A second officer
must confirm that exact amount. Either officer can close the case by rejecting
with a reason at their stage. The requester cannot vote and a reviewer cannot
vote twice. This is a sequential approval process with a veto, not majority voting.

Check that a recommendation enters under review without reserving funds.
Confirm that only final approval reserves the money, and that an unsuccessful
confirmation caused by insufficient funds can be retried after funding.

## Phase 4 staging checklist

### Subscription and access

The provisional monthly prices are KES 150 for Starter, KES 300 for Growth and
KES 500 for Premium, with 100, 200 and 300 included SMS respectively. Confirm
commercial pricing before launch. Test an unpaid welfare-only group, a group
with an active welfare subscription, and a full Kitabu Yetu group. Verify the
new product renews independently and that it grants no loans or investments.
Check that a Chama Reminder subscription alone cannot access welfare requests.

### Appeals, policies and member records

Create an emergency appeal from **New scheme**. Choose a target and a last
collection date. Membership is required to contribute. The target displays
progress and does not cap donations. The deadline blocks new prompts and
receipt assignments after that Nairobi date. Confirmations for earlier prompts
can still arrive. Appeals have no recurring dues.

The waiting period runs from the group joining date. The service enforces it,
the minimum contribution and the benefit ceiling. Officers interpret the
constitution text. A private member can download their PNG membership card
and a CSV of their own contributions to the selected scheme. Check a second
member's receipts never appear in the CSV.

### Payments and reconciliation

1. With sandbox credentials, use **Pay by M-Pesa** for a selected fund.
   Check the prompt goes to the registered phone and the request is bound to
   that member and scheme. Refresh after confirmation. Replay the confirmation
   and verify one receipt and one journal. Check unmatched amounts go to review.
2. Test a whole-shilling approved award within the group's B2C pilot limits.
   A chairperson or secretary submits it for the applicant's registered phone.
   The treasurer and platform must authorise it. No payout goes directly to a
   named beneficiary. A treasurer receiving the benefit cannot approve it.
3. Verify the approved balance remains reserved until provider settlement.
   Check the cash and liability postings, fee, M-Pesa receipt, journal and
   request status together. An ambiguous or failed payout needs reconciliation
   before any new attempt. Keep the existing provider pilot controls enabled.

### Reminder delivery

Reminders default to off. For a scheme with monthly dues, an authorised officer
can select billed SMS or prepaid WhatsApp. WhatsApp requires an approved utility
template ID with two parameters in order, the scheme name and overdue amount
in KES. Configure the group wallet, sender, template, consent and dispatch
permissions before testing. No automatic fallback between channels is enabled.

The existing notify_contribution_reminders job processes completed Nairobi
months only. Check both the scheduled job and WhatsApp worker in staging.
Run twice with the same month and verify no duplicate reservation or SMS
attempt. Include paid-up, overdue and opted-out members in the test.
The scan reads up to 1,000 candidates per run, subject to the worker deadline.
Review dispatch records for suppressed or failed attempts. Enabling reminders
can incur messaging charges.

## Phase 5 pilot walkthrough

1. Visit `/welfare-yetu` on a phone. Follow the registration and sign-in links.
   Verify the product name survives switching between the forms. Check the displayed
   plan amounts and SMS allowances against approved pricing before publishing.
2. Open `/welfare` as an active manager and expand **Pilot checklist**.
   Use the members area to add participants and assign officers. Refresh the
   checks after changes. General welfare works without creating a named scheme.
   The reviewer target allows one manager to be the claimant under the strictest
   scheme. These milestones are guidance and do not authorise transactions.
3. Use a sandbox collection. Open **Check receipts** to see all schemes and
   reconcile the amount and reference. Use **Contribution history** for just
   the selected scheme. Confirm a view-only officer sees only their own records
   and cannot retrieve another member’s request by ID or access the setup endpoint.
4. At a narrow viewport check the request labels, status filters, review action,
   pagination and long names. Repeat with an integrated Kitabu Yetu group.
5. Verify role revocation, inactive membership and disabling the welfare module
   block access. Payouts retain their separate member payout permission and pilot
   controls. Pause onboarding on any privacy failure, duplicate posting or
   unreconciled payment. Preserve transaction references for investigation and
   reconcile outstanding provider callbacks before retrying.

Phase 5 requires no additional migration after 272.

## Phase 6 controlled collections pilot

**New welfare prompts default to paused.** Set `MPESA_ENV=sandbox` and
`WELFARE_COLLECTION_GROUPS` to one test group UUID on an isolated staging
deployment. Use comma-separated UUIDs for subsequent cohorts. Restart the
web instances after configuration changes. An empty list pauses new welfare
prompts across all groups. Existing callbacks, other payment purposes and
the separate payout pilot continue independently. Keep payouts and paid
reminders disabled for these tests.

### Release checks

1. Apply migrations through 272 on staging. Verify the database and Redis,
   sandbox credentials, registered test phone, public HTTPS callback and
   callback authentication. Confirm the manager sees **sandbox** and a group
   outside the cohort sees **paused**. Never enter a real M-Pesa PIN.
2. Use a test member to request KES 100 for a named scheme. Confirm one
   completed payment, one contribution for that member and scheme, one
   matching journal and one receipt. Retry callback delivery in the test
   harness and verify balances stay unchanged. Test cancellation and timeout.
3. The manager dashboard refreshes every minute while visible. It counts
   pending prompts older than 15 minutes, failures initiated in the past
   24 hours and completed prompts without matching payment and contribution
   records across all dates. It does not check the provider directly or
   send background alerts. Reconcile discrepancies against the provider
   and ledger before retrying. A cancelled prompt may count as a failure.
4. On stale or unmatched transactions pause expansion. For incorrect
   postings clear the group list, restart all instances and preserve the
   callback endpoint. Resume only after reconciliation and a clean retest.
5. Repeat on a physical phone and in both workspace modes. Record evidence
   before production approval. Production requires explicit `MPESA_ENV=production`
   and its own cohort configuration.

### Local mobile smoke test

With a local Next server on 127.0.0.1 port 3116, Chromium and playwright-core
available, run `node scripts/welfare-mobile.cjs`. Set CHROMIUM_PATH if needed.
The test exercises public navigation at 360 and 390 CSS pixels using a sample
county list. It never submits registration or payments.

## Phase 7 payment follow-up

In either workspace, open **Welfare → My M-Pesa payments** to see your own
welfare prompts across schemes. After a successful prompt submission, the
newest page opens and refreshes every 15 seconds while visible. A prompt
alone does not credit the fund. **Credited to welfare** means a completed
prompt has a matching completed payment and member contribution. The scheme
shown is the one originally requested. Check contribution history for any
later reassignment.

Managers can select **Delayed**, **Failed (24h)** or **Unmatched** in the
collections panel. Each list uses the same criteria as its counter. Use the
checkout reference, amount and Nairobi time to locate a case in the provider
and accounting records. Never ask a member for a PIN. If the member was
charged, avoid a second prompt until the original transaction is reconciled.
Refresh the list after correction. These screens read local records only
and cannot mark a payment paid, issue refunds or replay callbacks.

The group-scoped endpoint is `GET /api/v1/welfare/payments`. The default
filter is `mine` and requires `welfare.request`. Group filters `stale`,
`failed` and `unmatched` require `welfare.manage`. Pages start at 1 and
return up to 10 attempts. Pausing prompts keeps history available.
No additional migration or change to the collection allowlist is required.

## Phase 8 financial reporting and arrears

Managers in both workspaces can select **General welfare** or a named scheme
and open **Financial report & forecast**. Download the current snapshot as CSV.
Totals cover the life of the fund. Monthly flows cover six closed Nairobi
months plus the current partial month. Collections use the recording date and
current scheme assignment. A reassigned receipt can change prior monthly figures.
Payouts use the recorded disbursement date. Refresh before exporting.

Committee figures count votes in the displayed months. A request with two
approvals counts as one reviewed request and two votes. Single-officer
decisions use the recorded approval or rejection when no votes exist.
Mean hours measures submission to each vote. The open request count is current.

The outlook starts with available funds after reservations, adds the selected
percentage of collections from the last three complete months and subtracts
a repeat of those months’ payouts. Months without entries count as zero.
New schemes and one-off appeals may have little representative history.
Treat the result as a planning scenario. It changes no balances or authorisations.

For schemes with monthly dues, open **Member report**. The default view shows
overdue active members, largest arrears first. Search by name or clear
**Overdue only** to include everyone. The summary covers all active accounts
and the CSV includes only the filtered rows. Keep member exports private.
Arrears exclude the open month. The separate amount due includes it.

No new migration is required after 272. The reporting endpoint requires
`welfare.manage` and accepts a scheme UUID or `general` at
`GET /api/v1/welfare/report?schemeId=general`.

## Phase 9 member self-service

Apply migration 273 before deploying the updated application. Both workspace
modes use the same membership, scheme and permission checks.

- **My membership card** displays a QR code and includes it in the PNG.
  A manager should sign in to the issuing group before scanning with a phone.
  The code holds a random reference. Verification checks the member and active
  membership at scan time. Compare the returned name and number with the
  card. A copied code does not establish the holder’s identity.
- **Track claim** shows submission, review, decision and payment information.
  Officers who submit their own requests can select **Show only my claims**.
  While a claim is pending or under review, its original active membership can
  attach up to three JPEG or PNG images of 2 MB each. Crop unrelated details
  before upload. Images are resized and saved as JPEG without original
  metadata. The submitting membership and group welfare managers can read
  them. Uploads and document reads create audit records. Images remain in
  the database until the claim is deleted. Set a retention and backup policy
  before collecting sensitive records.
- **Contribution history → Receipt** downloads a text receipt for a contribution
  linked to a payment. The contribution ID and M-Pesa reference allow
  reconciliation. No SMS or email is sent.
- **Scheme constitution and waiting period** shows the current written rules
  and previous versions. Managers can publish a revision of up to 4,000
  characters. A stale edit must be reloaded. Changes do not modify benefit
  limits, payment amounts, waiting periods or existing claims.

Before launch, verify a real QR scan in a signed-in mobile browser, test a
deactivated membership, and check the upload size limit through the deployed
proxy. Verify that another group cannot retrieve a document by its ID.

## Phase 10 communications and launch checks

Apply **274** after 273 and before deploying the application. Database triggers
write to the existing in-app inbox in the same transaction as a new claim,
claim status change or payment-linked contribution. They do not backfill old
events. Repeated writes of the same status for a claim do not create extra
alerts. Approval and payment have separate notices. Claim descriptions,
documents, amounts and beneficiary names stay out of the inbox.

- Open **Welfare inbox** to see your notices and mark individual items read.
  The unread count refreshes every minute while the workspace is visible.
  English and Kiswahili are available for the inbox, review settings, main
  filters and claim submission labels. The browser remembers the preference.
  Automated alerts contain both languages in the shared portal. Announcements
  appear as written. Other screens and validation errors may remain in English.
- Managers can post a 3–600 character announcement to active group members.
  Review the audience before confirming. Posts are delivered in the app and
  do not use SMS or WhatsApp credits. New members do not receive prior posts.
- Managers can change the review window from 1 to 720 hours. The default is
  48 hours from submission, including time awaiting a second vote. The queue
  shows the total overdue and ten oldest open claims across schemes.
  **Open claim** selects the scheme and request. **Show all claims** clears
  the request filter. Overdue status does not grant approval or trigger payment.
- Standalone billing managers can check their covering plan, renewal and
  expiry dates and follow **Manage subscription** to the existing billing
  workflow. A covering Kitabu Yetu plan takes precedence.

### Staging release checklist

1. Verify migrations 268–274 and confirm the two notice triggers and active
   ledger accounts 1001 and 2102 pass the manager checks. Missing checks
   produce warnings. They do not suspend payments automatically.
2. With two isolated test groups, submit a claim, check the first and second
   reviews, and confirm the claimant receives one notice at each transition.
   Check an unrelated member and group cannot read or acknowledge it. Verify
   the queue with a backdated staging claim and confirm it clears on decision.
3. Confirm an announcement using test memberships only. Check active and
   inactive recipients, language switching, and the billing link for both
   subscription products. Verify no SMS, WhatsApp or email was dispatched.
4. Keep new payment prompts paused until sandbox reconciliation, physical
   phone checks, private upload tests and backup recovery have passed.
   A failed notice insert can roll back the originating transaction. Inspect
   callback retries and reconcile the provider record before resubmission.
   If rollback is needed, revert the web release first and preserve the
   notice history and payment records for reconciliation.

## Phase 11 staging validation and Kiswahili

The language selector now covers the welfare workspace's beneficiary forms,
payment prompts, card verification, claims, reviews, scheme configuration,
committee reports, arrears and pilot checks. Names, announcements and policies
stay as entered. CSV files, downloaded documents, some validation and provider
messages, and the wider Kitabu Yetu billing screens may still use English.
No additional database migration is required after 274.

### Run the sandbox checks

Use a staging checkout with development tooling installed and environment
variables injected by its secret manager. The command reads the process
environment directly. Use an isolated staging database with a read-only
account that can see the target group's records.

1. Set `WELFARE_PILOT_GROUP_ID` to the test group's UUID. This selects the
   group to inspect and grants no permissions. Set `MPESA_ENV=sandbox`.
   Configure the Phase 6 sandbox collection allowlist and existing M-Pesa
   settings on staging. Keep production credentials out of this environment.
2. Run `npm run welfare:preflight`. Missing settings or a non-sandbox mode
   stop the command before database access. Database checks run in a
   read-only transaction with a statement timeout and rollback.
3. Review every **CHECK** line. Exit code 1 indicates a failed check.
   Verify the active workspace, subscription window, account codes, notice
   triggers, reviewer coverage, paid reminder settings and pending payment
   exceptions. Investigate any unmatched or overdue payment before retrying.
4. A passing result checks local configuration and database state only.
   It cannot verify credentials, network reachability, callback delivery,
   Redis connectivity, feature flag targeting or mobile usability.
   Use the Phase 6 and 10 staging checklists for these release decisions.

### Bilingual mobile acceptance

On a test phone, switch to Kiswahili and reload. Confirm the preference
persists. Check that the collection mode says **majaribio** before using
test credentials. **Malipo halisi** indicates real payments. Stop the sandbox
test if it appears. Confirm the amount, member and scheme are unchanged
across language switches. Open a claim in each language and distinguish
**Limeidhinishwa** (approved) from **Limelipwa** (paid). Repeat with a
manager account and check the overdue list, reporting and payout prompts.

## Phase 12 release checks

Run `npm run test:integration -- welfare-pilot` only against a disposable,
fully migrated PostgreSQL database. The suite clears tenant data. Repeat
with the CI tenant role configured. Both products must issue a member card,
deny cross-group access, process a claim and keep private details out of notifications.

The production workflow checks both Welfare Yetu account links before
promotion and on the live domain. Keep collection groups empty until
callback and reconciliation checks pass. Publishing the app does not
authorize a live payment. For application rollback, promote the previous
verified build and retain the additive migrations and member records.

## Phase 13 M-Pesa verification

Run `npm run test:integration -- welfare-mpesa` only on the disposable
integration database. The suite clears tenant data. It exercises the collection,
callback and statement routes for both subscription products. Axios simulates
Daraja OAuth and STK responses, Redis is mocked and the test runs deferred
callback work explicitly. No phone receives a prompt.

Before sending a sandbox prompt, configure a dedicated test group and sandbox
credentials, including a private `MPESA_CALLBACK_TOKEN`. Run
`npm run welfare:preflight` in that sandbox. Verify the provider delivers a
callback to the HTTPS endpoint with the configured token. Match the checkout
ID to a processed callback, a completed payment, one member receipt, a balanced
journal and one notification. A 200 acknowledgement alone does not establish
settlement. Cancel a separate prompt and verify no additional receipt appears.
Keep live groups disabled until the provider checks and reconciliation pass.
