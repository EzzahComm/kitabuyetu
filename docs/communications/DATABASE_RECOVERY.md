# Database recovery before the communications release

**Production recovery remains unverified.** The encrypted rehearsal used the isolated, masked pre-230 application database. It covered 198 public tables. Supabase reported 42 additional managed tables across Auth, Storage, Realtime, Functions and migration history. Those tables were absent from the local source.

## Scope and prerequisites

[The recovery utility](../../scripts/ops/postgres-recovery.py) creates an encrypted logical backup of the PostgreSQL database named `postgres`. It requests all schemas, data and large objects using `pg_dump` in custom format. A separate encrypted role export excludes role passwords. The restore command always initializes a new private cluster and has no destination connection option.

- Use Python 3.11 or newer on Linux, age 1.2 or newer and current patched PostgreSQL 17 clients. The rehearsal runner also needs compatible PostgreSQL 17 server binaries, C.UTF-8 and the source's extensions. Run as an unprivileged account with a trusted PATH.
- Use an approved low-traffic window with no role or schema changes. Row verification requires a second full scan of ordinary tables and a sort per table. Long snapshots can hold back vacuum. Check available disk, memory and connection capacity. The role export is separate from the consistent data snapshot.
- The backup runner needs an approved direct or session-mode connection with read access to every required object. Supply `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE=postgres`, an owner-only `PGPASSFILE` and `PGSSLROOTCERT` through protected configuration. The remote connection requires certificate and hostname verification. Use the verified Supabase connection details. Avoid transaction pooling.
- Encrypt for the operator's independently verified age X25519 public recipient. Keep its private identity under separate control. Use a private directory outside the repository for storage. Store the resulting archive off the runner in approved, access-controlled, durable storage. Keep the printed verification pin in a separate trusted record.
- Restore only trusted backups in a disposable runner with outbound connections blocked, no live credentials, no application workers and encrypted scratch space. A database dump may execute code during restoration. A private database socket prevents inbound network connections. The runner must separately enforce outbound isolation.

## Create and check a backup

The examples use operator-provided paths. Never paste passwords, keys or database URLs in the command line, chat, tickets or CI logs.

```sh
umask 077
python3 scripts/ops/postgres-recovery.py backup "$BACKUP_DIRECTORY" \
  --recipient "$AGE_PUBLIC_RECIPIENT"
```

The output directory has three encrypted files. The manifest contains checksums of the database and role archives plus the source verification results. Preserve all three files together. If an export fails, the command exits unsuccessfully. A folder beginning with `.incomplete-` is never a recovery point.

On the isolated runner, set `ARCHIVE_DIRECTORY` to the copied backup directory, `AGE_IDENTITY_FILE` to an owner-only private identity outside that directory, `VERIFICATION_PIN` to the independently retained manifest digest and `SCRATCH_DIRECTORY` to a short owner-only path. Both directories must be mode 0700.

```sh
python3 scripts/ops/postgres-recovery.py rehearse "$ARCHIVE_DIRECTORY" \
  --identity "$AGE_IDENTITY_FILE" --pin "$VERIFICATION_PIN" \
  --scratch "$SCRATCH_DIRECTORY" --communications
```

Omit `--communications` for recovery verification alone. The additional mode requires the pre-230 schema and a restricted `app_tenant` role. It runs migrations 230–232 only in the new cluster, stops on preflight conflicts, checks all five post-migration counts and compares the original table fingerprints again. It stops and removes the disposable cluster on completion. After a host failure, quarantine any remaining scratch volume and securely dispose of it.

## Acceptance criteria

1. Record the source, snapshot window, PostgreSQL version, schema inventory, encryption recipient fingerprint, separately retained manifest digest, storage location, elapsed recovery time and operator sign-off in the restricted operations log. Do not publish backup files or keys.
2. Verify that the intended production schemas are present, including managed schemas. Check the actual counts against the live catalog for the same release. A successful application-only run does not satisfy this gate.
3. Review any missing managed roles, version mismatches, permission errors, unavailable extensions, restore errors or unexpected counts before continuing. Never silently exclude a failing schema. Use the [Supabase backup and restore guidance](https://supabase.com/docs/guides/platform/backups) for platform-managed recovery. A standard local PostgreSQL installation can lack the hosted extensions and privileges.
4. Verify login and tenant access separately, restore role passwords through the secret manager, review scheduled jobs and publications, verify financial balances and inspect replay queues before reconnecting services. Never connect a test restore to a live provider.
5. Confirm separate recovery of Storage object bytes, platform configuration, vault keys and other external secrets. The PostgreSQL export covers database content only. It does not supply those dependencies or point-in-time recovery.

The utility compares unordered SHA-256 row fingerprints and counts for ordinary non-extension tables, RLS flags and policies, installed extension versions and constraint inventory. For CHECK constraints it compares names, validation status and referenced columns because PostgreSQL can rewrite equivalent expressions. These checks do not prove semantic equivalence, sequence positions, every privilege or managed service behavior. Verify those separately before authorization.
