# PR 292 Careers and HR remediation

## Recommendation

Review the replacement branch `codex/pr-292-hr-remediation`. Merge only after
the required website build and staging checks pass. Leave HR mail off during
that release. The maintainer retains the decision on the original PR.

## Consolidation

- Latest fetched `main` is `8798e7ff`. PR 292 ends at `e164dae2` and PR 293
  at `2a3c568a`.
- Comparing both series from `17063e79` shows that `14ec3aee` on main already
  contains the guarded Careers, HR, and preview compatibility functionality
  from PR 292. Its later mail verification notes remain in main.
- The final outreach commit in each PR and the existing main commit
  `b98cfa2a` have the same stable patch ID. Current main also contains later
  outreach inbox and WhatsApp changes absent from both PR heads. The
  replacement starts at main and contains no replayed outreach patch.
- The migration 228 file is byte-identical between PR 292 and main. The
  replacement does not add or modify a migration.

## Remediation

The public Careers API returns HTTP 429 with Retry-After when the address
limit is reached. It returns success only after the service returns a
committed application ID. Vacancy and CV validation now precede the
address allowance. The IP/global guard still runs before reading the body.
A corrected submission can proceed after validation failure. A transient
failure after address reservation still consumes an attempt. The same
submission resolves to the existing record under the database lock.

Only HR workers reserve capacity in the HR SMTP budget. Staff MFA, member
OTP, and other transactional mail use the existing SMTP adapter without
that dependency. A shared provider can still impose account-wide quotas.
Confirm independent quotas or measured headroom before enabling HR.

HR routes revalidate the member's live platform role and active status.
Delegated reviewers also need a current HR grant and active employment.
Revocation and termination block new downloads. Cleared CVs and authorized
employee documents use five-minute signed links, with no-store responses.
A previously issued bearer URL remains valid until expiration unless the
underlying object or signing authority is removed.

## Migration and data audit

- Migration 228 sorts after 227 and before 229. It builds on the existing
  employees, applications, tasks and job stages. The entire ordered migration
  series applied to a disposable Postgres 17 database.
- A synthetic screening-stage application inserted before 228 retained its
  stage and empty CV field after the migration and produced no historical
  outbox item. New constraints target new nullable fields, and the hire
  uniqueness index applies to accepted hires only.
- Local catalogue inspection verified RLS and denied direct anon/authenticated
  reads across all nine new HR tables. The service role retained the intended
  access. A separate storage catalogue fixture confirmed both buckets are
  private after the migration, including an existing public resumes bucket.
  This fixture does not verify deployed Storage object policies.
- The migration includes table changes and nonconcurrent index creation. For
  a database that lacks 228, check migration history, row counts, lock impact,
  backups and point-in-time recovery before scheduling a migration window.
  Where 228 is recorded, leave it in place.
- The safe rollback is to keep `HR_MAIL_MODE=off`, restore the previous
  application revision if needed, and retain schema and outbox records.
  Reconcile any already claimed mail by Message-ID. Do not drop the tables,
  clear pending rows, undo private-bucket settings, or reverse historical
  migration metadata as part of an application rollback.

## Verification and rollout gates

| Gate                       | Result                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| Unit suite                 | 125 suites, 1,243 passed, 10 TODO                                                            |
| Local Postgres integration | Seven passed across the Careers workflow and remediation suites                              |
| Static checks              | Type check passed. Lint reported 30 warnings and zero errors                                 |
| Production website build   | Attempted. Turbopack could not fetch DM Mono, Inter, Jost and Open Sans through Cloud egress |
| Studio                     | Outside this branch. No Studio change or deployment                                          |
| Live service verification  | Pending staging access                                                                       |

The regression suite uses synthetic data and mocked SMTP and Storage.
It covers failed storage, corrected CVs, concurrent submissions and hires,
saturated HR budgets alongside transactional sends, live role demotion,
reviewer revocation, staff access, quarantine, and document signing.

Before rollout, run the normal build in CI or an authorized staging
environment with Google Fonts access. Verify the actual Supabase migration
ledger, private buckets and object policies, a scanner with current virus
definitions, and signed URL behavior using synthetic files. Confirm
Sanity and Redis vacancy admission, HR job scheduling, mailbox quotas and
TLS, and operator permissions for dry-run retention. Verify approved
retention periods and legal hold procedures. Storage deletion and database
purge are separate operations, so reconcile missing objects after any
interrupted purge before retrying.

No paid service or incremental provider spend was involved in this work.
Existing storage, scanning, SMTP quotas, and cron/runtime overhead still
need operational ownership. No production data, migration, deployment,
pull request status, or real email was changed.
