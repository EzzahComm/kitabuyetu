#!/usr/bin/env python3
"""Compare an exported Supabase migration ledger with local SQL files.

Offline only: no database connection, credentials, migration execution, or ledger edits.
Exit 0 = aligned; 2 = strictly behind (review required); 1 = invalid/diverged.
"""
import argparse
import json
from pathlib import Path
import re
import sys
from datetime import datetime

FILE_PATTERN = re.compile(r"^(\d{14})_(.+)\.sql$")
VERSION_PATTERN = re.compile(r"^\d{14}$")


def valid_version(version):
    # Applied history includes legacy pseudo-timestamps; versions are identifiers.
    return isinstance(version, str) and bool(VERSION_PATTERN.fullmatch(version))


def calendar_version(version):
    try:
        datetime.strptime(version, "%Y%m%d%H%M%S")
        return True
    except ValueError:
        return False


def repository_versions(filenames):
    versions = {}
    for filename in filenames:
        match = FILE_PATTERN.fullmatch(filename)
        if not match or not valid_version(match.group(1)):
            raise ValueError(f"Invalid migration filename: {filename}")
        version = match.group(1)
        if version in versions:
            raise ValueError(f"Duplicate repository version: {version}")
        versions[version] = filename
    if not versions:
        raise ValueError("No repository migrations found")
    return versions


def ledger_versions(payload):
    entries = payload.get("migrations") if isinstance(payload, dict) else payload
    if not isinstance(entries, list):
        raise ValueError("Expected a migration list or an object with a migrations list")
    versions = {}
    for entry in entries:
        if not isinstance(entry, dict) or not valid_version(entry.get("version")):
            raise ValueError("Invalid migration ledger entry")
        version = entry["version"]
        if version in versions:
            raise ValueError(f"Duplicate ledger version: {version}")
        name = entry.get("name")
        if name is not None and not isinstance(name, str):
            raise ValueError(f"Invalid migration name: {version}")
        versions[version] = name
    return versions


def reconcile(filenames, payload):
    expected = repository_versions(filenames)
    applied = ledger_versions(payload)
    missing = sorted(expected.keys() - applied.keys())
    unexpected = sorted(applied.keys() - expected.keys())
    latest = max(applied, default=None)
    gaps = [v for v in missing if latest and v < latest]
    name_differences = [
        {"version": v, "ledger_name": applied[v], "repository_file": expected[v]}
        for v in sorted(expected.keys() & applied.keys())
        if applied[v] is not None and applied[v] != expected[v][15:-4]
    ]
    status = "diverged" if unexpected or gaps else "behind" if missing else "aligned"
    return {
        "status": status,
        "repository_count": len(expected),
        "applied_count": len(applied),
        "latest_applied_version": latest,
        "missing_count": len(missing),
        "missing_files": [expected[v] for v in missing],
        "unexpected_versions": unexpected,
        "gaps_before_latest": [expected[v] for v in gaps],
        "name_differences": name_differences,
        "legacy_noncalendar_versions": [
            v for v in sorted(expected.keys() | applied.keys()) if not calendar_version(v)
        ],
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path, help="Exported JSON migration ledger")
    parser.add_argument(
        "--migrations-dir", type=Path,
        default=Path(__file__).resolve().parents[2] / "supabase" / "migrations",
    )
    args = parser.parse_args(argv)
    try:
        filenames = [p.name for p in args.migrations_dir.iterdir()
                     if p.is_file() and p.suffix == ".sql"]
        report = reconcile(filenames, json.loads(args.ledger.read_text(encoding="utf-8")))
    except (OSError, ValueError) as exc:
        print(f"Migration preflight failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2))
    return {"aligned": 0, "behind": 2, "diverged": 1}[report["status"]]


if __name__ == "__main__":
    sys.exit(main())
