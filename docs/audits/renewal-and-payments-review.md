# Kitabu Yetu · Desktop and mobile review

**Scope** · Working changes from aff17f1f. UI UX Designer’s critique, accessibility, dashboard and mobile guidance informed the review. The browser matrix measures route rendering and horizontal overflow. A successful page response can still contain loading, error or permission states.

## What changed

| Priority | User task and evidence | Implementation |
| --- | --- | --- |
| Critical | A group could use paid features after its renewal date because an active status alone granted access. A read-only check confirmed the reported record was overdue. | The API gate, entitlement list, plan summary, feature lookup and campaign eligibility share a coverage rule. The dashboard waits for entitlements before rendering protected pages. A locked group can still sign in and pay. |
| Critical | Send money opened a collection request. The two actions move money in opposite directions. | Officers with Treasury permission can send from the standard or focused dashboard and command palette. Phone and business payments have distinct validation, a recipient and amount review, an edit option and a separate approval submission. Retrying an unchanged request within the form reuses its identifier. Collection has a separate action. Member disbursements retain their own workflow. |
| Major | A failed query could show a zero balance, no tasks, a moderate risk rating, or no upcoming birthdays. The admin header claimed universal uptime. | Unknown values and failed reads are distinguished from legitimate empty states. Removed the unconditional system health claim and unread marker. The dashboard notification icon opens member notifications. |
| Major | The browser scan found mobile overflow on SMS, Reminder messages, enterprise API keys and admin risk. | Tabs wrap, endpoint text breaks, and risk tables scroll within their cards. Phone controls have larger targets. Dialogs scroll vertically and the member navigation reserves safe-area space. |
| Major | Keyboard users could reach closed navigation and could not activate clickable table rows or reveal passwords. | Shared drawers manage focus, background interaction, Escape and return focus. Shared tables respond to Enter and Space. Improved input labels, error announcements, search names, password controls and skip navigation. |
| Major | Some shortcuts stayed available without the matching permission. The local role reset also omitted the messaging read permission from migration 140. | Nested dashboard links and palette commands follow permission checks. Reminder birthday editing requires messaging management. The reset fixture preserves officer messaging reads. |
| Major | Risk and branch export buttons had no behavior. | Risk exports a summary. Branches exports only visible filtered rows. CSV tests checked filtering, totals and a formula-like name. |
| Major | Payouts requested 200 members at once and received HTTP 422. Shares and M-Pesa reallocations used the same unsupported limit. | All three pickers load pages of 100, remove duplicate IDs and offer a retry on failure. Large groups should be benchmarked for server-side search. |
| Moderate | Account links, a staff notice, the enterprise submit button and featured pricing text failed automated contrast checks. | Darkened brand links and the button on white, lightened the staff notice on navy and used opaque white pricing text. |

## Rollout decisions

- Renewal is due on the first uncovered database date. Explicit expiry takes effect earlier when applicable. Records without either date get one cycle from the start. This applies to active and trial records, across monthly through annual cycles. Check agreements for grace days or sponsored exceptions before rollout.
- Protected API calls now verify coverage live. Monitor database traffic. The browser periodically refreshes entitlement data. Existing sign-in, billing recovery, callback, self-service and staff exemptions remain. The group paywall does not suspend the individual’s login.
- The UI does not change stored billing statuses. Reconcile overdue records, receipts and any reporting or scheduled jobs that still use raw status. No production data was edited.
- The review used local builds and fixtures. No deployment, live M-Pesa transaction, STK prompt, WhatsApp approval, email or SMS was sent.

## Verification and evidence

[Download the route and role matrix](./ui-role-coverage.csv). Each row describes one route template, role and viewport width. Blank signed-in columns mean no signed-in measurement was taken. A route can redirect or display a restriction while returning HTTP 200. Results combine the original scan with targeted rechecks after changes.

| Check | What the result establishes |
| --- | --- |
| Chromium rendering | 172 page templates, 464 route and role combinations, 928 measurements at 360 and 1440 pixels. No remaining page or main-area horizontal overflow or uncaught page errors in these samples. 910 responses returned 200. Eight missing dynamic records and the domain-dependent enterprise entry returned 404 at both widths. |
| Fixture roles | Public and authentication pages, chairperson, secretary, treasurer, member, super admin, CEO, support and organization coordinator. Synthetic identities and failed API responses exercised shells and error states. This does not verify populated data, successful admin authentication or every permission combination. |
| Signed-in local checks | 488 measurements with local PostgreSQL accounts on 59 group and personal routes for four roles plus eight Reminder routes for a Reminder-only treasurer. Local Redis was simulated. Checks affected by the simulator’s missing counter expiry were repeated without throttling. Rate limiting was outside this test. |
| Key journeys | Six scenarios at both widths. Officers saw the appropriate actions, members landed in self-service, Reminder-only users reached Reminder, and an expired group reached billing even via the send deep link. Checked collection separately, invalid recipient handling, review, edit, approval submission and retry with a stable request ID. Outbound submission used simulated responses. |
| Automated tests | 1,374 unit tests passed with 10 marked for future work. The integration run passed 727 with 15 skipped and one timeout. A longer targeted run passed all 35 tests including that timeout. Separate tenant isolation tests passed 27 of 27. |
| Member lookup | The signed-in payout recheck cleared the six HTTP 422 observations on the members endpoint. A separate 101-member fixture confirmed that a chairperson could find and select the last member at both widths. Unit tests covered duplicates and failure on a later page. |
| Accessibility | Selected axe rules on eight public and account pages at both widths. Login keyboard validation and password visibility passed. After contrast fixes only the brand wordmark on home, pricing and privacy was flagged. Logo text is exempt from WCAG 1.4.3. |
| Build | Production webpack build, TypeScript, changed-file ESLint and whitespace checks passed. Build warnings included local environment settings, metadata base URL and the deprecated Edge runtime. |

## Remaining release checks

1. Verify the expired, renewed and trial cases against representative staging invoices. Check the renewal boundary in the configured database time zone. Confirm any contractual grace period before deployment.
2. Repeat admin and enterprise sign-in, MFA, organization switching and privileged writes in staging. Verify allowed and denied API responses against actual role grants and add-ons. The signed-in sweep saw access denials on CRM, marketing, M-Pesa and staff routes. No extra rights were granted to force these checks through.
3. Seed real detail records and branded domains. The placeholder requests produced 404s and credit-score validation errors. Thirty-nine signed-in samples on five detail routes had no main text at capture time. Verify successful detail views and recovery states separately.
4. Run provider sandbox approval, rejection, cancellation, delayed callback, reconciliation and duplicate delivery tests before enabling payments. Verify the ledger changes exactly once.
5. Test on physical phones with the keyboard open, zoom, VoiceOver and TalkBack. Chromium viewport checks and selected automated rules do not certify accessibility or native device behavior.
