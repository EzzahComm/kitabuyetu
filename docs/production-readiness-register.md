# Production readiness working register

Local checks only. The approved consolidated register and sequence have yet to be located. Reconcile these observations with their original IDs before release.

## Repository stabilization

Base 2801f620. The separate enterprise pilot worktree has local changes and remains untouched.

- #333 1e622918 produces the identical merge tree 7cbbcfd8. All 11 paths pass Prettier. Five onboarding Node tests and 24 Jest tests across mpesa-status-route, mpesa-unrouted and mpesa-bill-ref pass. No replay required.
- #328 99ab3f42 and #341 64406981 each merge cleanly with main in isolation. Together they conflict in billing entitlements, topbar, subscription gate, billing, campaign plans and feature flags. Use #328 as a local integration base for its payment verification, Nairobi calendar and SMS function. Extract independent fixes from #341. Reconcile explicit expiry, renewal, grace and undated grants before rollout.
- Keep #336 fe41eab9 (27 updates), #337 41361d7f (ESLint), #338 76148ba5 (TypeScript) and #339 efd34910 (jest-dom) separate pending lockfile and compatibility tests. No dependency updates in this batch.

No deployment or hosted database changes. PRs remain open.
