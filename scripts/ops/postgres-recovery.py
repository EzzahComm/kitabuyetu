#!/usr/bin/env python3
"""Encrypted logical backup and isolated PostgreSQL 17 recovery drill.

See docs/communications/DATABASE_RECOVERY.md. There is deliberately no option
to restore into an existing database. No credentials belong on the command line.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
BASE = {"PATH": os.environ["PATH"], "LC_ALL": "C", "TZ": "UTC"}
PSQL = ["psql", "-qXAtw", "-v", "ON_ERROR_STOP=1"]
PARTS = ["database.dump.age", "roles.sql.age", "checks.json.age"]
# Hash individual rows in the database. Sort their digests so heap order and
# duplicate rows survive the comparison. No row contents leave psql here.
CHECKS = r"""
set timezone='UTC';
set datestyle='ISO, YMD';
set intervalstyle='postgres';
set extra_float_digits=3;
set bytea_output='hex';
set search_path=pg_catalog;
set row_security=off;
-- Include a schema inventory and a fingerprint of policies and constraints.
-- The migration rehearsal excludes its new schema on its final comparison.
with relations as (
  select c.oid,n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where c.relkind='r' and n.nspname not in ('pg_catalog','information_schema')
    and n.nspname !~ '^pg_' and not exists (
      select 1 from pg_depend d where d.classid='pg_class'::regclass
      and d.objid=c.oid and d.deptype='e')
), objects as (
  select jsonb_build_array('table',nspname,relname,relrowsecurity,relforcerowsecurity)::text as item
  from relations
  union all
  select jsonb_build_array('policy',r.nspname,r.relname,p.polname,p.polcmd,p.polpermissive,
       pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid),
       (select array_agg(role_name order by role_name collate "C") from (
          select case when id=0 then 'public' else pg_get_userbyid(id)::text end as role_name
          from unnest(p.polroles) as ids(id)) roles))::text
  from relations r join pg_policy p on p.polrelid=r.oid
  union all
  -- pg_dump round trips can move array casts or flatten AND expressions
  -- in CHECK text. Compare their inventory, validation and named columns.
  select jsonb_build_array('constraint',r.nspname,r.relname,k.conname,k.contype,k.convalidated,
      case when k.contype<>'c' then pg_get_constraintdef(k.oid) end,
      (select array_agg(a.attname order by a.attname::text collate "C")
       from pg_attribute a where a.attrelid=k.conrelid and a.attnum=any(k.conkey)))::text
  from relations r join pg_constraint k on k.conrelid=r.oid
  union all select jsonb_build_array('extension',extname,extversion)::text from pg_extension
)
select (select count(*) from relations where nspname='public'),
       (select count(*) from relations where nspname in
        ('auth','storage','realtime','supabase_functions','supabase_migrations')),
       encode(sha256(convert_to(string_agg(item,'' order by item collate "C"),'UTF8')),'hex')
from objects;
select format(
  'select %L, count(*), encode(sha256(convert_to(coalesce(string_agg(h, '''' order by h collate "C"), ''''), ''UTF8'')), ''hex'')
     from (select encode(sha256(convert_to(to_jsonb(t)::text, ''UTF8'')), ''hex'') as h
           from only %I.%I t) x',
  encode(sha256(convert_to(format('%I.%I',n.nspname,c.relname),'UTF8')),'hex'),
  n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and n.nspname not in ('pg_catalog','information_schema')
  and n.nspname !~ '^pg_' and not exists (
    select 1 from pg_depend d where d.classid='pg_class'::regclass
    and d.objid=c.oid and d.deptype='e')
order by n.nspname::text collate "C",c.relname::text collate "C"
\gexec
"""


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(args, env=BASE, data=None):
    # Errors from libpq can contain a URL or failing data. Report only the stage.
    result = sp.run(args, env=env, input=data, stdout=sp.PIPE, stderr=sp.DEVNULL)
    require(result.returncode == 0, f"{args[0]} failed (exit {result.returncode})")
    return result.stdout


def stream(source, target, source_env, target_env, output):
    # Both ends must succeed. Never spool the cleartext dump to a file.
    with sp.Popen(source, env=source_env, stdout=sp.PIPE, stderr=sp.DEVNULL) as producer:
        try:
            result = sp.run(target, env=target_env, stdin=producer.stdout,
                            stdout=output, stderr=sp.DEVNULL)
        finally:
            producer.stdout.close()
        require(result.returncode == 0, f"{target[0]} rejected stream")
        require(producer.wait() == 0, f"{source[0]} failed")


def private_dir(path):
    directory = path.resolve(strict=True)
    stat = directory.stat()
    require(directory.is_dir() and stat.st_uid == os.getuid() and stat.st_mode & 0o077 == 0,
            "Use an owner-only directory (mode 0700)")
    require(not directory.is_relative_to(ROOT), "Use storage outside the repository")
    return directory


def checks(raw):
    header, *rows = raw.splitlines()
    require(re.fullmatch(rb'[0-9]+\|[0-9]+\|[0-9a-f]{64}', header), "Inventory check failed")
    public, managed, catalog = header.decode().split("|")
    require(rows and all(re.fullmatch(rb'[0-9a-f]{64}\|[0-9]+\|[0-9a-f]{64}', r) for r in rows),
            "Table verification incomplete")
    return {"tables": len(rows), "public": int(public), "managed": int(managed), "catalog": catalog,
            "digest": hashlib.sha256(b"\n".join(rows)).hexdigest()}


def checksum(path):
    with path.open('rb') as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def encrypt(recipient):
    return ["age", "--encrypt", "--recipient", recipient]


def backup(args):
    dest = private_dir(args.directory)
    require(re.fullmatch(r"age1[a-z0-9]{58}", args.recipient), "Expected an age X25519 public key")
    # Only forward connection fields, never a connection string, service file,
    # shell tracing, or application credentials.
    env = {**BASE, "PGCONNECT_TIMEOUT": "15", "PGOPTIONS": "-c default_transaction_read_only=on"}
    for name in ("PGHOST", "PGPORT", "PGUSER", "PGDATABASE", "PGPASSFILE", "PGSSLROOTCERT"):
        if os.environ.get(name):
            env[name] = os.environ[name]
    require(env.get("PGDATABASE") == "postgres" and env.get("PGUSER") and env.get("PGHOST"),
            "Set PGHOST, PGUSER and PGDATABASE=postgres")
    if not env["PGHOST"].startswith("/"):
        env["PGSSLMODE"] = "verify-full"
        env["PGGSSENCMODE"] = "disable"
        require(env.get("PGPASSFILE") and env.get("PGSSLROOTCERT"),
                "Remote connections require PGPASSFILE and PGSSLROOTCERT")
        auth = Path(env["PGPASSFILE"])
        require(auth.is_file() and auth.stat().st_mode & 0o077 == 0 and
                not auth.resolve().is_relative_to(ROOT), "Use an owner-only passfile outside the repository")
    require(env.get("PGPORT", "5432") != "6543", "Use direct PostgreSQL or session pooling")
    folder = Path(tempfile.mkdtemp(prefix=".incomplete-", dir=dest))
    try:
        with (folder / PARTS[1]).open("xb") as out:
            stream(["pg_dumpall", "-w", "-l", "postgres", "--roles-only", "--no-role-passwords"],
                   encrypt(args.recipient), env, BASE, out)
        # Hold an exported repeatable-read snapshot until the dump and row
        # fingerprints complete. Avoid false mismatches on concurrent writes.
        with sp.Popen(PSQL, env=env, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.DEVNULL) as session:
            try:
                session.stdin.write(b"begin isolation level repeatable read read only;\n"
                                    b"select pg_export_snapshot() where current_database()='postgres'"
                                    b" and current_setting('server_version_num')::int/10000=17;\n"
                                    b"\\echo ready\n")
                session.stdin.flush()
                snapshot = session.stdout.readline().strip()
                require(re.fullmatch(rb"[A-F0-9a-f-]+", snapshot) and session.stdout.readline() == b"ready\n",
                        "Expected a PostgreSQL 17 snapshot")
                with (folder / PARTS[0]).open("xb") as out:
                    stream(["pg_dump", "-w", "-Fc", "--lock-wait-timeout=5s",
                            "--snapshot=" + snapshot.decode(), "postgres"],
                           encrypt(args.recipient), env, BASE, out)
                raw, _ = session.communicate((CHECKS + "\nrollback;\n").encode())
                require(session.returncode == 0, "Source verification failed")
            finally:
                if session.poll() is None:
                    session.terminate()
        expected = checks(raw)
        manifest = {"source": expected, "files": {name: checksum(folder/name) for name in PARTS[:2]}}
        (folder/PARTS[2]).write_bytes(run(encrypt(args.recipient), data=json.dumps(manifest).encode()))
        final = dest / ("ky-postgres-" + secrets.token_hex(8))
        folder.rename(final)
        print(f"Encrypted backup created at {final} ({expected['tables']} tables)")
        print(f"Public tables {expected['public']}, Supabase managed tables {expected['managed']}")
        print(f"Pin separately for restore: {checksum(final/PARTS[2])}")
    finally:
        if folder.exists():
            shutil.rmtree(folder)


def rehearse(args):
    archive = private_dir(args.directory)
    tmp = private_dir(args.scratch)
    require(re.fullmatch(r"[/a-zA-Z0-9_.-]+", str(tmp)) and len(str(tmp)) < 65,
            "Use a short absolute scratch path without spaces")
    key = args.identity.resolve(strict=True)
    require(key.is_file() and key.stat().st_mode & 0o077 == 0 and
            not key.is_relative_to(archive) and not key.is_relative_to(ROOT),
            "Use a private age identity outside the backup")
    require(checksum(archive / PARTS[2]) == args.pin, "Backup verification pin mismatch")
    decrypt = ["age", "--decrypt", "-i", str(key)]
    manifest = json.loads(run(decrypt + [str(archive / PARTS[2])]))
    for name in PARTS[:2]:
        require(checksum(archive / name) == manifest["files"][name], "Archive checksum mismatch")
    require(run(["initdb", "--version"]).split()[-1].startswith(b"17."), "Need PostgreSQL 17 server")
    work = Path(tempfile.mkdtemp(dir=tmp, prefix="ky-recovery-"))
    cluster = work / "data"
    user = "drill_" + secrets.token_hex(8)
    env = {**BASE, "PGHOST": str(work), "PGPORT": "55432", "PGUSER": user,
           "PGDATABASE": "postgres", "HOME": str(work)}
    try:
        run(["initdb", "-D", str(cluster), "-U", user, "--auth-host=reject",
             "--auth-local=trust", "--locale=C.UTF-8"], env)
        run(["pg_ctl", "-D", str(cluster), "-l", os.devnull, "-w", "-o",
             f"-k {work} -p 55432 -h ''", "start"], env)
        identity = run(PSQL + ["-c", "select current_setting('data_directory'),"
                               "current_setting('listen_addresses'),inet_server_addr() is null"], env)
        require(identity.strip() == f"{cluster}||t".encode(), "Destination isolation failed")
        stream(decrypt + [str(archive/PARTS[1])], PSQL, BASE, env, sp.DEVNULL)
        stream(decrypt + [str(archive/PARTS[0])],
               ["pg_restore", "-w", "--exit-on-error", "--single-transaction", "-d", "postgres"],
               BASE, env, sp.DEVNULL)
        restored = checks(run(PSQL, env, CHECKS.encode()))
        require(restored == manifest["source"], "Restored table fingerprints differ")
        print(f"Isolated restore matched {restored['tables']} tables, policies, constraint inventory and extensions")
        print(f"Public tables {restored['public']}, Supabase managed tables {restored['managed']}")
        if not restored['managed']:
            print("No managed tables present. This does not verify hosted Supabase recovery.")
        if args.communications:
            test_migrations(env, restored)
    finally:
        if (cluster / "postmaster.pid").exists():
            run(["pg_ctl", "-D", str(cluster), "-m", "fast", "-w", "stop"], env)
        shutil.rmtree(work)


def test_migrations(env, restored):
    # Only invoked on a private cluster created by rehearse().
    def sql(path):
        return run(PSQL, env, (ROOT / path).read_bytes()).strip()

    require(run(PSQL + ["-c", "select to_regnamespace('communications') is null and "
                       "exists (select from pg_roles where rolname='app_tenant' and "
                       "not rolsuper and not rolbypassrls)"], env).strip() == b"t",
            "Expected the pre-230 schema and a restricted app_tenant role")
    for number in (230, 231, 232):
        if number == 231:
            require(not sql("scripts/ops/preflight-mpesa-claims.sql"), "Conflicting historical keys")
        migration, = (ROOT / "supabase/migrations").glob(f"*_{number}_*.sql")
        sql(migration)
    require(sql("scripts/ops/verify-mpesa-claims.sql") == b"0|0|0|0|0",
            "Payment verification failed")
    previous = CHECKS.replace("where c.relkind='r'", "where n.nspname <> 'communications' and c.relkind='r'")
    require(checks(run(PSQL, env, previous.encode())) == restored,
            "Migration changed historical table contents")
    print("Migrations 230–232 passed, historical fingerprints unchanged")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    save = actions.add_parser("backup")
    save.add_argument("directory", type=Path)
    save.add_argument("--recipient", required=True)
    test = actions.add_parser("rehearse")
    test.add_argument("directory", type=Path)
    test.add_argument("--identity", required=True, type=Path)
    test.add_argument("--pin", required=True)
    test.add_argument("--scratch", required=True, type=Path)
    test.add_argument("--communications", action="store_true")
    args = parser.parse_args()
    require(os.geteuid() != 0, "Run as an unprivileged operator")
    for tool in (["pg_dump", "pg_dumpall", "psql"] if args.action == "backup"
                 else ["psql", "pg_restore", "pg_ctl"]):
        require(b" 17." in run([tool, "--version"]), "PostgreSQL 17 tools required")
    if args.action == "backup":
        backup(args)
    else:
        rehearse(args)


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        sys.exit(str(error))
    except (OSError, ValueError, KeyError, TypeError, sp.SubprocessError) as error:
        sys.exit(f"Recovery operation stopped ({type(error).__name__}). Check inputs and tool access.")
