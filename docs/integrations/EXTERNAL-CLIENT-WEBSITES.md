# Connect an externally hosted client website

## Subira International

- Subira International runs in a dedicated Vercel project at `https://subirainternational.kitabuyetu.co.ke/`.
- Kitabu Yetu serves `/subira` on its Vercel deployment. The route returns a temporary redirect to that fixed HTTPS address and drops inbound query parameters.
- An externally hosted site can link to [Enterprise sign-in](https://www.kitabuyetu.co.ke/enterprise/login) and [Enterprise signup](https://www.kitabuyetu.co.ke/register-organization) today. Staff complete sign-in and MFA on Kitabu Yetu and use its Enterprise portal for billing and administration.

## API integration

Use the client website's backend as the API client. A public site can use links alone. If the website needs protected account or billing information, enable that after registering Subira's actual Kitabu Yetu organization and verifying its domain.

1. Register an organization-scoped application with an exact HTTPS callback URL. Use authorization code with PKCE and state for delegated staff sign-in. Check current organization membership and permissions when issuing or using scoped access. Store the website's session and tokens server-side.
2. For background processes, issue a separate revocable credential scoped to the minimum organization operations. Keep credentials in the cPanel backend. Add versioned endpoints for the agreed onboarding and billing actions. The portal's admin routes are scoped to authenticated staff sessions.
3. Start with read access to the current plan, invoices and payment status where those records are supported. Scope write operations separately, such as creating a programme invite. All API calls must use the same product, billing and membership rules as the Kitabu Yetu portal.
4. Keep invoicing, checkout and payment confirmation on Kitabu Yetu. If the client needs status updates, send signed webhooks with stable event IDs so its backend can safely handle retries. Test tenant isolation and duplicate events before activation.

For pilot capabilities and configuration, see [Enterprise identity, APIs and billing events](./ENTERPRISE-IDENTITY-AND-BILLING.md).

## Published Enterprise CMS content (optional external rendering)

The `GET /api/public/enterprise-sites/<hostname>` endpoint is explicitly opt-in. In the central application, set `ENTERPRISE_EXTERNAL_SITE_DOMAINS` to a comma-separated list of exact lowercase `hostname=organization-uuid` pairs. Unset, invalid, unlisted or duplicate hostnames return 404. The exact external feed does not require `ENTERPRISE_PLATFORM_HOSTS`; leave shared-host routing unchanged. For sites served by the central application itself, use the [domain verification runbook](../platform/enterprise-domains.md). A mapping alone does not verify a domain or activate a plan. Keep unique verified ownership, Premium+ white-label access, active billing coverage and a valid published CMS revision. Removing any of these stops public content serving on the next request.

The response includes only the requested hostname, publicly branded organization name and validated public site content. It omits UUIDs, domain challenges, editorial drafts, staff data and ledger fields, suppresses closed contributions and event links at the appropriate time, and is not cached. Store no bearer tokens or DB credentials in the static website. Use a fixed HTTPS central application URL. A separately hosted static website may read the published feed directly: the response sends `Access-Control-Allow-Origin` only for the exact verified `https://<hostname>` when the pinned public entry is active and published. It never grants credentialed CORS, wildcard origins or stale unpublished content. `Vary: Origin` and private/no-store apply. Existing hosts may alternatively use a fixed same-origin rewrite. The endpoint inherits the ordinary anonymous API limit. It provides no write, commerce checkout or authentication endpoints. Staff authenticate on the canonical Kitabu Yetu origin; branded login requires the verified hostname and the matching organization pin, even when shared-host routing is disabled. Branding does not grant membership or select an authenticated workspace. Use `sites/jessy-trends` as an example of an independent frontend in preview mode.

For a mapped external hostname, a current platform super-admin can also prepare the CMS and generate the DNS proof under **Admin → Organizations → the verified client record**. This reuses the existing Premium+ and coverage gates and revision-checked CMS; an organization-locked session cannot switch to another client. External-only domain actions are confined to the configured hostnames and cannot override an unrelated existing pending or verified address. The mapping does not publish content, alter DNS or grant client staff membership.

Publish CMS content only with client approval; verify the contact and campaign destination before enabling the mapping. In protected staging test two organizations, unpublish, switch the mapped UUID, downgrade and expire verification, then confirm 404. Remove the mapping and/or unpublish before offboarding. In production configure actual UUIDs only in the environment; never commit them to this repository.
