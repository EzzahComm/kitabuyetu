# Production readiness working register

Local checks only. The approved consolidated register and sequence have yet to be located. Reconcile these observations with their original IDs before release.

## Repository stabilization

Base 2801f620. The separate enterprise pilot worktree has local changes and remains untouched.

- #333 1e622918 produces the identical merge tree 7cbbcfd8. All 11 paths pass Prettier. Five onboarding Node tests and 24 Jest tests across mpesa-status-route, mpesa-unrouted and mpesa-bill-ref pass. No replay required.
- #328 99ab3f42 and #341 64406981 each merge cleanly with main in isolation. Together they conflict in billing entitlements, topbar, subscription gate, billing, campaign plans and feature flags. Use #328 as a local integration base for its payment verification, Nairobi calendar and SMS function. Extract independent fixes from #341. Reconcile explicit expiry, renewal, grace and undated grants before rollout.
- Keep #336 fe41eab9 (27 updates), #337 41361d7f (ESLint), #338 76148ba5 (TypeScript) and #339 efd34910 (jest-dom) separate pending lockfile and compatibility tests. No dependency updates in this batch.

No deployment or hosted database changes. PRs remain open.

## Migration version collision

Local merge 6836318e exposed two migrations at 20261220140000. The new checkout test failed on that duplicate. Kept main's enterprise outreach version and moved only the pending club SQL to 20261220140030 with identical content. Confirm the target ledger before using this mapping anywhere hosted.

All 12 offline preflight tests pass. All 277 SQL files replayed in order on an empty local PostgreSQL database after role bootstrap. An earlier replay with an existing app_tenant role stopped at historical migration 133 on a missing outbox policy. The clean replay follows CI role creation order. A hosted upgrade still requires separate ledger and policy checks.

The existing CI migration job now runs the 12 offline checks. Before entitlement changes, 67 tests passed across ten PostgreSQL suites including payment gating, dues, journals and financial reconciliation. All 31 restricted-role tests passed across six suites with app_tenant confirmed NOSUPERUSER and NOBYPASSRLS. Jest reported delayed shutdown.
