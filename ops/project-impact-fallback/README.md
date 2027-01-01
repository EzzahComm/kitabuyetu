# Independent, static Kitabu Yetu fallback (not deployed)

This folder is a framework-free, read-only candidate for independently hosted service information. It does not need the primary app, database, Redis, login, API key, external scripts or a paid database. Keep it on a distinct hosting failure domain from the primary origin; do not merely create a Vercel alias of the primary deployment. Do not register a domain, change DNS or pay for another provider without authorization.

Publish only these shell files (`index.html`, `styles.css`, `app.mjs`) to a separately approved static origin. **There is no private cache or service worker.** Serve the shell with a short public TTL (e.g. 5 minutes), while `status.json` and `snapshot.json` use `Cache-Control: no-store`. Use HTTPS, disable directory listings, credentialed CORS and any write routes. Serve CSP including `frame-ancestors 'none'` and nosniff as response headers; the HTML has a restrictive CSP as defense in depth.

- `status.json` is optional: `{"schemaVersion":1,"checkedAt":"<UTC ISO timestamp>","state":"operational|degraded|outage"}`. A separately authorized independent monitor should write only a verified non-sensitive verdict from outside the main origin. No automatic publication is configured by this change. Missing, malformed, future or >10-minute-old status is unknown, not operational. A probe's failure is not proof of a provider outage; document the test and incident decision.
- `snapshot.json` is optional: **only** the authenticated group officer's separately approved `Download approved public snapshot` artifact. Never commit real data or use a private partner response. Explicitly authorize public publication and verify the exact file and audience, preferably from a fresh authenticated download immediately before upload. Validate public snapshot structure, expiry, labels, small population/inference risk and remove it promptly when revoked. An already downloaded or third-party archived public copy cannot be recalled. No automatic upload, partner credential or secret is used.
- Missing/expired/malformed or partner artifacts fail closed. The page displays the snapshot review date and expiry and never reports stale values as live; it won't show the payload after expiry even during an origin outage. This is informational continuity only, not failover for payments, data entry or authenticated accounts. Do not replay a payment without reconciliation.

Deploy the static shell separately only after review. Test with the primary origin blocked, no status, stale status, approved public sample, expired sample, malformed/partner payload and revocation/removal. Verify the public origin has no authenticated endpoints, remote tracking calls, private exports or service-worker caches. Measure uptime and costs before committing to a contracted SLA. The main application remains the source of truth.

## Initial rollout and direct-file expiry

Start status-only: omit `snapshot.json` entirely until the project owner approves the disclosure policy and an independent publisher demonstrates scheduled origin deletion and CDN purge at expiry/revocation. The browser hides expired payloads, but that does not remove the JSON file at its unauthenticated URL. Test that direct retrieval returns not found after expiry/removal, with the primary application unavailable, and that no public archive or cached version remains under operator control. Previously downloaded copies cannot be recalled. Never publish partner files or private project data.

## Status-only implementation (safe first rollout)

The separate `status-only/` candidate implements the first rollout without any snapshot support.
It is deliberately distinct from the optional public impact-report shell: it never requests
`snapshot.json`, renders any project figures, uses the production worker secret, calls payment providers,
or accepts authenticated requests. The status collector samples three fixed public GET endpoints:
liveness, the public landing page and the cached public county reference API. It retries only failures
once (at most six total requests per check), uses timeouts and bounded response reads, and strips all
responses/error details. A site outage verdict needs repeated failures of both website probes; access
restrictions, rate limits, unexpected payloads and ambiguous states do not establish an outage.
Payment, messaging and private reporting explicitly stay unknown until independent safe evidence exists.
Public-data availability does not establish live database health.

### Local smoke test and package

From the repository root:

```sh
node --test scripts/ops/independent-status.test.mjs ops/project-impact-fallback/app.test.mjs
node scripts/ops/independent-status.mjs --output dist/status-only-observation
node scripts/ops/independent-status.mjs --worker-package dist/status-only-worker
```

These commands create **new** output directories; they refuse to overwrite an existing one.
The first package makes one read-only public observation and copies only the approved status shell,
contract, stylesheet and response-header file plus the sanitized status record. It is for local
verification, not an automatically refreshed published site. Do not deploy its record as a permanent
status claim: both server and browser reject missing, future, malformed and more-than-ten-minute-old
checks. A reader may manually refresh; the browser timer expires stale data locally without background
network polling. No cookies, credentials, analytics, private records or service worker.

### Independent auto-refresh candidate (not provisioned)

The second package is an optional **Cloudflare Workers Static Assets + KV** adapter.
It includes `worker.mjs`, the same portable collector and schema, and an example Wrangler config with
no active schedules, no real binding ID, no public route and monitoring disabled. Its allowlisted
`public/` directory has **no** `status.json`, `snapshot.json`, collector/worker source, private files
or credentials. The public shell is served as static CDN assets; only `/status.json` runs the Worker,
returning one sanitized KV record with `Cache-Control: no-store`. The Worker rejects invalid/expired
records, unknown routes, non-GET/HEAD requests and any direct snapshot request. Storage failure or a
disabled monitor returns unknown. A five-minute Cron Trigger would write the single status key with
ten-minute expiry (288 writes/day; normally 864 primary GETs/day, at most 1,728 on repeated failures).
No application secrets and no production DB access are needed. Do not run a new static-site build
every five minutes: update the small status key only. Prefer the static asset path for the page itself
rather than a paid/always-running proxy.

Reference: [Workers static asset binding](https://developers.cloudflare.com/workers/static-assets/binding/),
[cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), and
[KV quotas/pricing](https://developers.cloudflare.com/kv/platform/pricing/). Current Free-tier limits
must be checked against account-wide usage before enabling; these are request-count estimates, not
a guarantee of free hosting.

### Explicit approval and launch checklist

1. Obtain approval for a distinct hosting account/failure domain and dedicated status key namespace.
   Check current plan and quotas; decline paid upgrades. Create no real namespace, DNS route or
   credentials before approval. Keep the initial test hostname private/limited to operators.
2. Prepare the allowlisted Worker package. Review every asset in `public/`; use a real dedicated KV
   binding only in the approved account, not existing application or payment storage. Confirm
   `MONITOR_ENABLED=false` and no Cron Triggers at first. Do not commit tokens, real namespace IDs or
   local provider configuration.
3. In the separately approved test environment, turn on the monitor and configure a five-minute cron
   (`*/5 * * * *`). Validate the direct status URL, response headers, hard bounds, expiry, and that
   missing, stale, unavailable, 429, malformed and storage-error cases show unknown/degraded rather
   than a fabricated all-system healthy claim. Disable the primary origin in the test browser,
   confirm the independent host continues to serve its shell, and verify no requests to the primary
   from the visitor browser.
4. Verify `/snapshot.json` and private/unexpected URLs return not found, with no report assets in the
   deployment. Exercise disabling the monitor and stale namespace records. Check actual monitoring
   latency, request volume and cost; use the approved host status URL before considering a custom DNS
   subdomain. DNS and public announcement are separate consent steps.
5. After separate approval, configure an independent status hostname, keep the main application the
   source of truth and measure availability. Do not publish impact aggregates until the distinct
   disclosure and direct-file purge/revocation gates have been satisfied.

### Custom status subdomain with external DNS (alternative Pages package)

For the existing Vercel-managed `kitabuyetu.co.ke` DNS zone, do not change the apex,
nameservers, email, wildcard or unrelated records just to use a separate status host.
A Workers custom domain requires a Cloudflare zone; a Cloudflare Pages custom
**subdomain** can instead use an external DNS provider's CNAME. The portable
Pages package reuses the status-only contract, shell, and collector:

```sh
node scripts/ops/independent-status.mjs --pages-package dist/status-only-pages-unique
```

This creates two **disabled** examples:

- `pages/`: static public shell, `404.html`, and an exact `_routes.json` include
  for `/status.json`. Only that endpoint invokes the read-only Pages Function,
  which validates the one dedicated KV key using the existing Worker reader.
  Neither collector nor private project artifacts are in the public asset directory.
- `monitor/`: a separate scheduled Worker with no public route, preview, assets
  or HTTP read endpoint. It reuses the existing bounded collector and writes only
  the same dedicated status key on an authorized schedule. No cron is configured
  in the example.

See [Pages external-DNS custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/),
[Pages Functions routing](https://developers.cloudflare.com/pages/functions/routing/),
[Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/)
and [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/). The
current Free tier's quota is account-wide. The five-minute collector uses 288 KV
writes/day; public readers use at most one KV read for each valid request.
Static shell requests do not need to invoke a Function. No new paid service is
authorized by this example, and quotas must be verified against the actual account.

On an explicitly authorized account, prepare the two projects against the same
new status-only KV namespace, keeping example flags off, no cron, no public monitor
route, no access tokens or real namespace IDs in source control. Verify the
Pages preview hostname and direct status response first. Then separately
authorize/enable the bounded schedule and check the full launch checklist above.
Choose the Pages failure policy so static informational assets remain available
if Function quota is exhausted; there is no static status.json, so readers
show unknown instead of stale healthy. Prove that behavior and verify the
404 response for snapshot/private paths on the actual host. Retain the provider's
independent Pages hostname for users if the main domain's DNS itself is unavailable.

Only after the independent status site is verified, add
`status.kitabuyetu.co.ke` through the Pages custom-domain flow, then its exact
provided target as a CNAME in Vercel DNS. Do not guess the target or assign it
as an alias of the primary application. Preserve all other records, check for
hostname conflicts, verify DNS and HTTPS before advertising the URL. No custom
domain has been assigned by this package.

Keep `impact.kitabuyetu.co.ke` separate and unpublished until the project
owner authorizes the disclosures, reviewed snapshots, expiry and removal/purge
tests. A public informational landing screen with no project data can be
considered separately; private access stays on the existing authenticated
Project Impact flow. The approved scoped partner API remains on the existing
Kitabu Yetu API, not on the status host.

### Existing Truehost/cPanel hosting (no new paid service if plan permits)

The static status design also works on an existing Apache/cPanel host **if the
actual account permits** a dedicated addon/subdomain, supported Node.js CLI
(Node 20+ with built-in fetch), outbound HTTPS, `flock`, and a five-minute cron.
Truehost documents its [cPanel cron jobs](https://docs.truehost.com/docs/core-services/web-hosting/create-cron-jobs)
and [Node.js support](https://docs.truehost.com/docs/core-services/web-hosting/how-to-setup-node-js-app-in-cpanel);
those documents do not establish the current account's entitlements or quotas.
Use the existing entitled account instead of purchasing a new plan, when those
requirements and the deployed tests pass. This is an optional alternative to
the Pages/Worker approach; do not run both collectors for the same site.

```sh
node scripts/ops/independent-status.mjs --cpanel-package dist/status-cpanel-unique
```

The package contains a strictly allowlisted `public/` static shell with Apache
`.htaccess` and an initially missing `status.json`, plus a separate `private/`
Node CLI producer with no HTTP entrypoint and no provider credentials. Install
only the public shell under a dedicated document root, not the main app, an
existing client website, or an email service. Install the private directory
outside **every** public document root with mode 0700, on the same filesystem,
using canonical real paths. The producer checks the public allowlist and rejects
symlinks, unexpected content, insecure or nested private folders before probing.
It writes a single validated record to a private temporary file and atomically
renames it to `status.json`; it never overwrites unrelated files or discloses
raw probes. A failed/missed publication leaves the old record, whose age the
browser checks and invalidates.

Keep the scheduled job disabled at installation. Check actual plan availability,
Apache `mod_rewrite`, `mod_headers`, permitted `AllowOverride`, correct
JavaScript/JSON MIME types, and headers. The example denies non-GET/HEAD and all
paths other than the shell, the sanitized status JSON, and the provider's
narrow TLS challenge file locations. The producer checks nested challenge directories and token files for allowed names, ownership, symlinks/hardlinks and bounds; actual provider certificate checks and Apache link behavior still require verification. No private source, directory listing,
partner/snapshot content, or application cache. Do not weaken these controls to
work around a host error. Test an operator-only or provider preview first,
including missing/expired status, malformed response, exact 404 for private
paths, encoded paths, no-origin browser traffic, and primary-origin outage.
If the shared host cannot enforce this behavior, stop and choose an approved
alternative.

Only when authorized, set the actual verified Node and flock executable paths
and the dedicated canonical root. A five-minute cron can then execute a command
like this (replace every example path with confirmed paths; do not use
the example command on a live account):

```sh
MONITOR_ENABLED=true /usr/bin/flock -n /home/ACCOUNT/ky-status-private/status.lock /ABSOLUTE/NODE /home/ACCOUNT/ky-status-private/truehost/publish.mjs --public-dir /home/ACCOUNT/ky-status-public >/dev/null 2>&1
```

[Truehost's acceptable use policy](https://truehost.com/acceptable-usage-policy/) requires suppressing cron-generated email for a five-minute job; redirect only this job's output, not unrelated cron notifications. The static JSON is a dated observation, not a live health API: a direct request may retrieve the last old observation; the browser must render unknown after ten minutes. Do not schedule if the plan's minimum interval exceeds the ten-minute freshness
contract or if the host prohibits the request volume. Flock prevents concurrent
jobs; no always-running server or new database is required. Expect normally
864 public GETs/day and at most 1,728 on repeat failures, with 288 small writes
at five-minute intervals. Check actual resource use and account limits; no
paid upgrade is assumed. To pause, remove/disable just this cron; cached status
expires locally to unknown. Retain the independent host's verified alternative
URL for DNS-wide outages.

After the host and domain-specific TLS are verified, use only the exact
`status.kitabuyetu.co.ke` A/CNAME target required by the existing host in the
Vercel-managed DNS zone. Preserve the apex, www, MX, TXT, nameservers and other
records; never change any unrelated cPanel addon or existing site. The impact
subdomain remains separate, and no programme data may be published without the
approved disclosure workflow.
