# Communications API

All paths use existing session middleware, the normal success envelope and server-side schema validation. Group routes require Kitabu Yetu entitlement and the outreach module when workspace modules are restricted. Roles are re-read from active memberships. Organization routes use the backoffice audience and the lead check. Platform operations require a super administrator. No browser receives a Meta token or Daraja secret.

## Group routes under /api/v1/communications

| Method | Suffix      | Body or response                                                                                                      | Access                            |
| ------ | ----------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| GET    | preferences | Effective category opt-ins, permissions and pilot availability                                                        | Active member                     |
| POST   | preferences | category, allowed. Consent is scoped to the current number and group                                                  | Self                              |
| GET    | wallet      | Balances, funding attempts, usage, templates, campaigns and permitted statements                                      | Secretary, chairperson, treasurer |
| GET    | statement   | Optional kind, from, to and before ledger ID. Returns up to 50 postings and a next cursor                             | Treasurer or chairperson          |
| POST   | recipients  | Optional search and after cursor. Returns up to 50 active members with IDs and names, plus next                       | Secretary or chairperson          |
| POST   | draft       | templateId, memberIds and parameters. One per officer per group for 24 hours. Re-select schedule and payer on restore | Secretary or chairperson          |
| POST   | quote       | templateId, memberIds (1–1,000), parameters, optional sponsorId and scheduledAt (UTC)                                 | Secretary, chairperson            |
| POST   | confirm     | quoteId. A duplicate returns the existing authorization                                                               | Same initiator                    |
| POST   | cancel      | quoteId. Releases only unsent items                                                                                   | Initiator or chairperson          |
| POST   | budget      | daily, monthly, preferred and threshold in integer cents                                                              | Treasurer, chairperson            |
| POST   | topups      | phone, kes in whole KES and requestId UUID                                                                            | Secretary, chairperson, treasurer |

Use `POST /api/v1/communications/recipients` to read the directory. The wallet overview no longer embeds a member list. Send `{}` for the first page or supply `search` for a case-insensitive, literal name match (120 characters maximum). For the next page, pass the returned `next` object as `after` with the same search. A null cursor ends the results. Names sort first and member IDs break ties. Clear the cursor when changing the search.

The composer retains selections across pages and searches. Select all applies to the visible page. Each campaign can include up to 1,000 distinct members. Directory inclusion does not imply consent. The quote and send checks still determine eligibility.

For drafts and quotes, pass one entry in `parameters` per approved template variable, in order. Use a fixed string or an object such as `{"field":"first_name"}`. Only `first_name`, `last_name` and `full_name` are supported. Strings remain literal, including text inside braces. The composer previews field labels. The server validates names for eligible members at quote and confirmation, then uses the current member profile after checking consent at dispatch. If a required name becomes invalid after confirmation, the worker cancels that recipient's delivery and releases the hold.

Deploy the updated worker before making personalized drafts and quotes available. Existing text-only campaigns remain compatible. Drain pending personalized intents before rolling back the worker.

Request a fresh quote after funding or changing recipients. Expiry is the earlier of ten minutes or rate expiry. The displayed maximum includes tax. A low balance, expired or invalidated quote returns a conflict. A blocked feature returns forbidden. No retry should generate a new request ID for the same payment.

## Organization routes under /api/admin/organization/communications

GET wallet, GET statement and POST budget or topups use the lead’s own organization wallet. POST sponsors takes groupId, optional programId, category, monthly cents, recipients, ends (UTC), roles and numeric priority. POST revoke accepts the sponsorship id. No personal or group debit is inferred.

## Statement dates and pagination

Group and organization statements accept inclusive Nairobi calendar dates in `YYYY-MM-DD` format. Omit either bound for an open-ended search. For example, `GET /api/v1/communications/statement?kind=charge&from=2026-12-01&to=2026-12-31` returns December charges, newest ledger ID first. Invalid dates and reversed ranges fail validation.

Keep the same filters and pass the returned `next` value as `before` for older entries. A null cursor means the last page. Changing filters starts a new search. Each response includes the authorized wallet's `walletId` and `ownerName`. CSV downloads contain only the displayed page, with amounts in cents and original timestamps.

The PDF action starts at the newest matching entry, even from an older page. It follows the existing cursor under the same permissions and filters, checking the wallet ID and ledger order at each step. A failed page or a wallet change stops the download. The browser renders KES amounts and Nairobi times locally. Available and held balances are the historical wallet balances after each posting, including the effects of transactions outside the filters. For very large statements, use narrower date ranges to reduce browser memory use.

## Platform routes under /api/admin/communications

| Method | Suffix          | Operation                                                                                                                                                   |
| ------ | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | overview        | Current-month results, open reviews, recent wallets, price versions and approvals                                                                           |
| POST   | prices          | Publish attested price with version, category, rules, minimumQuantity, verified, effectiveAt, expiresAt and optional organizationId                         |
| POST   | templates       | Register attested groupId, providerId, name, language, category, version, purpose, variables and body with verified true                                    |
| POST   | archive         | Disable a template by id before adding a new version                                                                                                        |
| POST   | status          | Wallet id, reason and frozen, suspended or active status                                                                                                    |
| GET    | disputes        | Oldest cases first, 20 per page. Use view=open or view=closed and pass next as the after cursor. Identifiers for payment providers and phones stay private. |
| POST   | propose-dispute | topupId, evidenceId (UUID), outcome (duplicate, no_debit or external_refund), verified=true. Missing checkouts without a conflict allow only no_debit.      |
| POST   | decide-dispute  | topupId, reviewId, decision (approve, more_evidence or wrong_outcome), verified=true. Requires a different reviewer.                                        |
| POST   | reconcile       | Top-up id. Uses stored authenticated evidence and a provider query                                                                                          |
| POST   | adjustments     | Reason plus kind and source. reverse or refund uses entryId as a string. release uses intentId. promotion uses walletId and cents                           |
| POST   | approve         | Adjustment id. Original requester cannot approve                                                                                                            |

The disputes endpoints recheck current active super administrator status in the database. The payer cannot propose or decide. Evidence IDs refer to independently verified finance records. The API validates the identifier format and records the attestation. It has no connection to a finance ticket system. Neither proposals nor approvals can grant credits, reassign claims or submit refunds.

Validation is in `lib/communications`. Category values are utility, marketing and authentication. Pricing also accepts service. Statement money is encoded as decimal strings of integer cents. Report revenue and costs use mills. Display timestamps in Africa/Nairobi. Treat phone inputs, callback payloads and parameters as sensitive. Limit access to records by purpose. The statement supports date and type filters, a CSV of the visible page and a PDF of all matching entries.

### Role details

System roles are mapped in `lib/communications/controls.ts`. A custom role must also carry the applicable permissions in the existing role record. These are `communications.wallet.view`, `communications.wallet.topup`, `communications.view_usage`, `communications.budget.manage`, `communications.send`, `communications.send_bulk` and `communications.schedule`. The worker rechecks the initiator before dispatch. Platform template, pricing, reconciliation and approval operations use the existing super administrator gate. A distinct second approver is mandatory for financial adjustments. No permission can redirect a charge to an individual wallet.
