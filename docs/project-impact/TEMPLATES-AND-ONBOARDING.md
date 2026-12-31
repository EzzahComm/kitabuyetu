# Project Impact starter templates and onboarding

## Scope

Extend the existing officer-only Project Impact page for a previously created service project. No new project or group is created automatically, no migration or additional paid dependency is needed, and the existing group-scoped disabled-by-default flag, subscription, workspace, membership and independent import review remain mandatory.

The built-in catalog is versioned and definition-only:

- **WEIN / women entrepreneurs and nutrition** (v1): six definitions matching the previously prepared private aggregate import contract, including sales, production cost, reported production profit, positive-sales records, zero-sales records and missing-sales records. The financial measures are reported, not audited; repeated observation counts are not unique beneficiaries or measured nutrition outcomes. Actual private source files and observations remain outside source control.
- **Water and sanitation / Ndengelwa-style** (v1): six proposed definitions for functionality, measured litres, period households, completed and passing water quality tests, and measured downtime. These are proposed definitions, not confirmed Ndengelwa indicators or results. The responsible project officers must agree on measures, scope, source, period and measurement protocol before use. No targets, data, locations or beneficiary counts are seeded.

## Officer workflow

1. Use the existing Projects workspace to create/select the actual service project. Open Project Impact and choose a starter template or define custom measures.
2. Read the definitions and compare them with current project definitions. The preview distinguishes missing, identical and conflicting definitions. Confirm only after checking applicability.
3. Register missing definitions atomically. A same-version conflict or newer definition version blocks the entire application; identical definitions are skipped. No existing definition is modified. Retrying a completed application inserts nothing. Use the manual definition workflow to create a new version if definitions need a different meaning or target rather than editing existing versions.
4. Download the blank reporting CSV starter. Fill actual inclusive reporting dates, aggregate decimal values and source references; leave genuinely missing values blank and remove non-applicable rows. No example values, private records or unverified measurements are included. Enter a source label and source version, open locally and validate the preview.
5. Confirm privacy and stage the import; another authorized officer independently approves or rejects it. Review only approved data internally before separately considering publication or partner sharing.

## Safety and acceptance criteria

- Server resolves the approved catalog by ID/version; rejects unknown versions, extra fields and missing confirmation. The template cannot create an import, observation, reference location, financial posting, release, entitlement, feature flag or permission.
- Existing project lock and tenant transaction prevent concurrent duplicate inserts. The 100-definition cap is checked before writing, and conflicts fail atomically. Audit records include only catalog ID/version, project, counts and the existing per-definition audit events.
- Cross-group, ineligible or read-only users and disabled/unallowlisted groups must fail; responses use private no-store. Missing data remains missing, not zero, and all starter targets remain null.
- Verify in disposable Postgres as non-bypass app_tenant: concurrent application, exact replay, partial application, conflict rollback, zero observations and ledger postings, and tenant/flag denial. Test the route's strict action and UI states; validate the blank CSV contract.
- No production database changes, module activation, publication, external access or deployment follows from this isolated implementation. Use a separate review and release approval; the previously approved code-only rollout has a different exact SHA.
