# Stage 11 · Controlled acceptance testing

**Hosted activation remains blocked.** The application under test was preview 15ed2c8f. Do not use the hosted preview as a sandbox until isolation is verified.

## Environment review

Vercel lists production and preview together on DATABASE_URL, Redis, JWT signing, cron, worker, encryption and several payment settings. The exact preview branch query returned zero branch overrides. A different integration branch has separate overrides. The general metadata response was truncated, so treat the visible settings as a minimum list of risks. No values were decrypted or compared. No hosted authentication or writes were attempted.

The separate Supabase release staging project has existing organisation and member rows. Metadata shows migration history through 20260813030000, no enterprise invoice, delivery or social draft tables, and no restricted app_tenant role. Do not run destructive tests, migrate or repurpose this project without confirming its ownership and intended use.

## Repeatable scope check

Use an authorised, complete Vercel environment metadata export. Pass only an array of objects containing key, target and gitBranch. Remove values before passing data to the tool. Do not commit exports.

```sh
node --test scripts/ops/preview-isolation.test.mjs
node scripts/ops/preview-isolation.mjs preview < redacted-env-metadata.json
```

Exit 1 identifies scope conflicts or missing settings. Exit 2 rejects malformed input. Exit 0 still requires comparing actual resource identities privately, checking independently generated keys, provider sandbox modes, inherited settings and the effective deployed revision. The tool is a manual diagnostic. It does not block deployments automatically.

## Completed checks

- Ran the built Next.js server on loopback with synthetic accounts, a fresh PostgreSQL 17 instance through migration 244, TLS and the restricted tenant connection. A local REST adapter translated the Upstash calls to disposable Redis. No hosted Upstash service was tested.
- Password and first-time authenticator verification succeeded for super admin, CEO and support. The operations API returned 200, 200 and 403 respectively.
- Chromium used the issued super-admin session to render the full operations and social review pages at 360 and 1440 pixels. The reporting selector switched to 90 days. Page widths matched the viewport.
- Verified owner-only access and headers for the three preview workbooks. Each temporary duplicate tab received two synthetic rows followed by a one-row replacement. Readback confirmed stale row removal. The temporary tabs were removed. The connector used the owner's access, so application federation and service-account permissions remain untested.
- Only Team Space was visible in ClickUp. No accessible Slack channel matched kitabu. No messages or publishing requests were sent.

## Activation order

1. Confirm a dedicated preview project, organisation owner, region and spending limit. Provision an empty database and separate Redis and secrets. Keep external notifications off, email in dry run and payment credentials sandbox-only. Confirm production identifiers are absent from all effective settings.
2. Apply reviewed migrations and tenant-role setup to that isolated destination. Redeploy the approved preview SHA. Repeat role checks using synthetic staff and verify cross-tenant denial. Never run cleanup suites against a shared database.
3. Confirm Google Cloud ownership. Follow the Stage 7 guide for preview federation and restrict access to the three preview files. Test the app's actual worker and verify refresh, replacement and revoked access before scheduling.
4. Verify private ClickUp and Slack destinations, then a test WhatsApp sender and a non-publishing editorial destination. Follow each stage's recovery guide and record evidence separately. Keep production behind separate approval.
