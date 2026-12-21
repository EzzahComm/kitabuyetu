"""Offline migration preflight tests (stdlib only)."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "migration_preflight", Path(__file__).with_name("migration-preflight.py")
)
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)

FIRST = "20261217020705"
SECOND = "20261220140030"
THIRD = "20261220140100"
FILES = [f"{FIRST}_238_member_dues.sql", f"{SECOND}_249_club_service.sql",
         f"{THIRD}_250_enterprise_sites.sql"]


def ledger(*versions):
    return {"migrations": [{"version": version} for version in versions]}


class MigrationPreflightTests(unittest.TestCase):
    def test_checked_out_migration_versions(self):
        directory = Path(__file__).resolve().parents[2] / "supabase" / "migrations"
        preflight.repository_versions(path.name for path in directory.glob("*.sql"))

    def test_aligned(self):
        result = preflight.reconcile(FILES, ledger(THIRD, FIRST, SECOND))
        self.assertEqual(result["status"], "aligned")
        self.assertEqual(result["missing_count"], 0)

    def test_behind_in_chronological_order(self):
        result = preflight.reconcile(list(reversed(FILES)), ledger(FIRST))
        self.assertEqual(result["status"], "behind")
        self.assertEqual(result["missing_files"], FILES[1:])

    def test_gap_diverges(self):
        result = preflight.reconcile(FILES, ledger(FIRST, THIRD))
        self.assertEqual(result["status"], "diverged")
        self.assertEqual(result["gaps_before_latest"], [FILES[1]])

    def test_unknown_version_diverges(self):
        result = preflight.reconcile(FILES, ledger(FIRST, "20261217000000"))
        self.assertEqual(result["status"], "diverged")
        self.assertEqual(result["unexpected_versions"], ["20261217000000"])

    def test_duplicate_repository_version_rejected(self):
        with self.assertRaises(ValueError):
            preflight.reconcile(FILES + [f"{FIRST}_duplicate.sql"], ledger(FIRST))

    def test_duplicate_ledger_version_rejected(self):
        with self.assertRaises(ValueError):
            preflight.reconcile(FILES, ledger(FIRST, FIRST))

    def test_invalid_version_rejected(self):
        with self.assertRaises(ValueError):
            preflight.reconcile(FILES, ledger("202612XX000000"))

    def test_malformed_export_rejected(self):
        with self.assertRaises(ValueError):
            preflight.reconcile(FILES, {"error": "not a ledger"})

    def test_name_difference_reported_without_rewriting_history(self):
        result = preflight.reconcile(FILES, [{"version": FIRST, "name": "old_name"}])
        self.assertEqual(result["status"], "behind")
        self.assertEqual(result["name_differences"][0]["version"], FIRST)

    def test_legacy_noncalendar_version_is_reported(self):
        version = "20260605240000"
        result = preflight.reconcile([f"{version}_historical.sql"], ledger(version))
        self.assertEqual(result["status"], "aligned")
        self.assertEqual(result["legacy_noncalendar_versions"], [version])

    def test_empty_ledger_is_behind(self):
        self.assertEqual(preflight.reconcile(FILES, [])["status"], "behind")


if __name__ == "__main__":
    unittest.main()
