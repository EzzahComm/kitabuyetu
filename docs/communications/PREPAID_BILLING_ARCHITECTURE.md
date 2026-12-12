# Prepaid architecture

Group authentication → active membership and permission → template and consent → frozen price and payer → atomic per-recipient holds → cron claim → Meta → signed event → settlement, release or exception.

Funding uses a committed attempt → Daraja STK → existing token-checked callback audit → correlation and query → one atomic liability credit. Communication funding must never enter contribution allocation. Provider I/O occurs outside financial transactions.

Use an unexposed PostgreSQL schema behind the server pool. Resolve scope from middleware. Keep intent, status and accounting distinct. Lock the quote and payer for authorization, and lock intent before wallet for settlement. Enforce unique financial event keys, immutable entries and nonnegative balances. A timeout after submission is an investigation, never permission to send again.

Review gates in order: replay migrations, verify exact ledgers under contention, test scoped APIs and provider fixtures, verify budgets and consent changes, then isolated sandbox. Live rollout requires owner authorization.
