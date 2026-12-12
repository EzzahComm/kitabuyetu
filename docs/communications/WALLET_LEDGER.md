# Wallet and ledger

Migration 230 creates an unexposed schema, one owner per wallet and one wallet per owner. KES balances are integer cents. Only the backend pool may access this schema. The service authenticates before privileged queries, rechecks membership and locks the corresponding tenant rows. A group session cannot supply a wallet, organization, actor, rate or per-message amount. The platform and individual owner shapes are reserved for later policy work.

| Operation               | Available | Reserved | Promotional |
| ----------------------- | --------: | -------: | ----------: |
| Verified top-up         |   +amount |        0 |           0 |
| Reserve                 |   −amount |  +amount |           0 |
| Release                 |   +amount |  −amount |           0 |
| Charge                  |         0 |  −amount |           0 |
| Reverse full charge     |   +amount |        0 |           0 |
| Record confirmed refund |   −amount |        0 |           0 |
| Approved promotion      |         0 |        0 |     +amount |

The posting trigger locks the wallet and records post-entry balances. The database rejects negative buckets and direct edits. Each hold has at most one final posting. Funding, approval and compensation references are unique. Conflict handling belongs at the source operation before inserting ledger rows. Never edit ledger rows to repair drift.

The quote ID is the confirmation idempotency key. The outbox and all holds commit together. Daily and monthly caps count authorized, unreleased messages in the Nairobi authorization period. Reversals do not restore these spending caps. A zero limit stops new authorizations. Low balance creates a group officer in-app alert once until recovery. No automatic payment occurs. Promotions remain isolated pending a spending policy.

The group wallet screen presents the 50 postings per page with filtered CSV export and the latest 20 payments. It polls pending payments. Secretaries see their own funding attempts. Treasurers and chairpersons see group history. Treat database exports containing phone snapshots as restricted financial records.
