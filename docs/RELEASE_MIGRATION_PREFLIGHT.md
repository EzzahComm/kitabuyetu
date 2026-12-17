# Release migration preflight

Use `scripts/ops/migration-preflight.py` before any migration rehearsal or
release decision. It compares the checked-out SQL filenames against an exported
migration ledger. It is offline and cannot apply migrations, connect to a
database, or modify the ledger.

Export only the migration version and optional name from the intended
environment to a temporary JSON file outside source control. Verify the project
identity and branch commit independently; the export cannot prove its origin.

The script accepts an array of objects or an object containing a
`migrations` array, for example:

```json
{ "migrations": [{ "version": "20260101000000", "name": "example_migration" }] }
```

From the integration checkout:

```sh
python3 scripts/ops/migration-preflight.py /path/to/ledger.json
python3 scripts/ops/test-migration-preflight.py
```

Interpret the exit code:

- **0 / aligned:** Every expected version is recorded. This does not prove
  schema equivalence, data integrity, backups, or approval.
- **2 / behind:** Only a chronological suffix is missing. Review the full
  ordered plan, SQL prerequisites and recovery evidence before rehearsal.
- **1 / diverged or invalid:** Stop; investigate unexpected, duplicate,
  malformed or out-of-order versions. Do not repair history automatically.

Review reported name differences separately, since a historical filename may
have been renamed without changing the applied version. Migration versions are
14-digit identifiers, not proof of a valid calendar timestamp; existing
non-calendar identifiers are reported as legacy warnings rather than renamed.
