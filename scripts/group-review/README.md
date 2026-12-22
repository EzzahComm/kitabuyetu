# Group review preview

Use Node 24. Run `node_modules/.bin/tsx scripts/group-review/check.ts` for a loopback HTTP test with mocked ClickUp, temporary SQLite and a new random key. No external request is needed. The test prints a database path and one pending event.

The Vercel preview disables the normal platform ClickUp integration, including other list writes. Run the sandbox separately. Keep production flags off. The sandbox must have a private **Kitabu Yetu Sandbox** space with a **Group Review Sandbox** list, no automations or customer records, and a dedicated restricted identity. Check workspace membership and automation settings independently. Name and ID checks alone cannot verify token scope.

Set KY_SANDBOX_TOKEN, KY_SANDBOX_SPACE and KY_SANDBOX_LIST only on the sandbox runner. Use KY_REVIEW_DB for an absolute path in a private persistent directory outside the repository. Generate KY_GROUP_SIGNING_KEY as 32 random bytes encoded in lowercase hex and provision securely on sender and receiver. Use separate keys and data directories per environment. Set KY_GROUP_REVIEW_HOOK to the controlled HTTPS receiver ending in /ky/group-review. Never use a raw Zapier hook.

Run `node_modules/.bin/tsx scripts/group-review/run.ts` with one argument below.

1. **serve** listens on loopback port 8791 behind the operator's TLS reverse proxy. Limit requests to 512 bytes. Maintain synchronized clocks.
2. **send** reserves one synthetic task, checks the remote list and task, then sends the signed event. Repeat with the same database to test retries. Reconcile a failed create manually before clearing reservations.
3. **pending** lists unconfirmed events. Submit each once to the disabled Zapier draft through the authenticated draft runner. Check run history before retrying an ambiguous submission.
4. **confirm** reads the trusted run object from stdin with id, status and output. Verify workflow identity and revision before supplying this object. A matching finished hold result closes the item. Recheck pending and compare sandbox task count and production audit records.

The inbox deduplicates by group and milestone for one lifecycle. Receiver acceptance is independent of Zapier completion. This preview uses operator-mediated dispatch. Automated delivery, multi-cycle keys, hosting, production retention rules and rollout need separate validation. Stop the receiver and revoke test credentials after testing.

## Automatic sandbox dispatch

Run `node_modules/.bin/tsx scripts/group-review/check-relay.ts` to exercise dispatch with an ephemeral test key and a simulated HTTP response. The actual sandbox worker runs with `node_modules/.bin/tsx scripts/group-review/run.ts relay` alongside the receiver, sharing KY_REVIEW_DB. Supply KY_SANDBOX_CATCH through protected configuration and KY_SANDBOX_KEY_FILE as the path to a restricted Ed25519 private key outside the repository. Only the public key belongs in the matching Zap. Keep both settings out of production.

Only the existing synthetic retention7 fixture is eligible. The receiver verifies the application HMAC before insertion. The worker reserves a single delivery in SQLite, signs the event and timestamp and submits to the sandbox catch hook. The Zap checks the signature, five-minute time window and pinned ClickUp task, name, list and space. No priority change is needed. A submitted event remains pending until confirmed against a trusted finished Zapier run with verified true, contact hold and send false. Earlier classifier-only drafts without verification cannot close a review.

Check run history before intervening on a reserved or uncertain attempt. The worker deliberately leaves ambiguous attempts for operator reconciliation. Do not remove the attempt record or issue a second POST without checking for delivery. The receiver protects against duplicate submissions from the local queue. The downstream read-only Zap still requires independent replay protection before any production use. This fixture and its signing key are scoped to the sandbox.

If outbound HTTPS requires an environment proxy, use Node 24 with NODE_USE_ENV_PROXY=1 and exclude loopback from proxying. Verify the receiver certificate with a trusted CA. Never disable TLS verification. When rotating keys, update the Zap's public key before testing the new signer.

The Zap source is in workflow.ts.template. Replace its public key placeholder with the sandbox SPKI public key in DER format encoded as base64. Bind ClickUpCLIAPI through Zapier and use Catch Hook. The signed payload is a base64url string so Catch Hook cannot reinterpret nested JSON. Reject any run whose version, verified flag, event fields or outbound contact policy differ from the expected values.

## Receipt monitor

Start the relay before the monitor. It creates the proofs table and saves a SHA-256 fingerprint of the exact signed envelope before each submission. Older reviews without a fingerprint stay pending for manual review. The monitor never reissues a POST.

Install the isolated monitor dependencies with `npm ci --ignore-scripts --prefix scripts/group-review/monitor`. Use a sandbox-only Zapier MCP server with workflow history and run detail read access. Supply ZAPIER_MCP_TOKEN from a secret manager to the monitor process only. Set KY_REVIEW_DB to the same private, persistent, absolute SQLite path as the receiver and relay. The process must run on the same host as the SQLite file. A Vercel build alone does not start these workers.

From the project root, run `node_modules/.bin/tsx scripts/group-review/monitor/poll.mjs --once` to check the connection. Omit --once for a 30-second poll interval. The monitor matches a single exact signed envelope among the most recent 100 live runs, then reads the authenticated run detail. It checks the pinned workflow and version, matching request, verified task, action and no-outreach result. Missing, ambiguous or unsafe results remain pending. Inspect backlog and run history if the required run has aged out of the window. Update the pinned version in receipts.ts only after verifying a new publication. Test with `node_modules/.bin/tsx scripts/group-review/check-relay.ts`.

Keep the monitor input trusted. The separate manual confirm command is for operator-reviewed recovery only. Neither local deduplication nor receipt matching prevents a second invocation at the webhook itself.

## Replay guard and persistent monitoring

The candidate workflow template requires StorageCLIAPI in addition to ClickUpCLIAPI. After signature, age and fixture checks, the Zap increments one reserved sandbox counter for this specific task and milestone. Only the first delivery may reach the read-only ClickUp lookup. Duplicate attempts stay on hold. If the first lookup fails, reconcile manually before any recovery. Never reset this key to retry a live event. The fixed key is valid only for this one synthetic lifecycle. Check provider atomicity, expiry and value format with a separate synthetic key before rollout. Run `node scripts/group-review/check-replay.cjs` for the local test using SQLite in place of Storage. This cannot verify the remote provider.

When several live runs have the same envelope fingerprint, the monitor requires exactly one verified acceptance. Every other run must explicitly report a duplicate for the same task and key with outreach held. Multiple accepted results, conflicting task IDs and incomplete histories stay pending.

The service definition in monitor/ky-review-monitor.service targets a dedicated Linux host running systemd and Node 24 at /usr/bin/node. Install the reviewed build and its dependencies including tsx at /opt/kitabuyetu. Provision the unprivileged ky-review account and a root-only /etc/ky-review/monitor.env containing ZAPIER_MCP_TOKEN from a secret manager. Keep the sender and relay keys outside that file. Configure the receiver and relay to share /var/lib/ky-review/reviews.sqlite with the monitor. Initialize the database first. Verify the unit against the target host before enabling it. Confirm that a controlled restart preserves the database, a signed test closes exactly once, and a missing token causes a visible service failure. The unit restarts on failure after 60 seconds. Hourly ChatGPT workflow checks cover remote status independently and do not watch the local process.
