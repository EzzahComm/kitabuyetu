# Enterprise branding and custom addresses

## Scope

An active Premium+ organisation with white-label access and billing coverage can use its name, colour and logo in the staff portal. The public custom address is a welcome page. Its sign-in button opens the branded sign-in screen on the canonical Kitabu Yetu origin. The authenticated workspace stays on that origin. The address does not select a tenant or grant membership. Existing MFA and organisation selection still apply. Group registration, the marketing site, email, invoices and receipts keep their existing branding.

The name comes from the organisation profile. Under Enterprise → White-label, upload a PNG, JPEG or WebP up to 4 MB. The browser scales the image to fit 96 × 96 and saves a PNG in the existing logo field. Prefer a square mark. An optional hosted logo must use HTTPS on an approved image host. A failed image falls back to the organisation initial. These details become public on a verified address. Obtain permission to publish them first.

## Staging and activation

1. Apply migration 237 to the isolated staging database before deploying. Confirm that the tenant role has the table grants and that the admin pool can resolve the public projection. Existing organisations and subscriptions are unchanged.
2. Set NEXT_PUBLIC_APP_URL to the canonical HTTPS application origin. Configure ENTERPRISE_PLATFORM_HOSTS as a comma-separated list of **all shared application hosts** including the actual preview and API aliases in that environment. Exact hosts only, without schemes, ports or paths. The canonical host and the two Kitabu Yetu corporate hosts are included automatically when routing is enabled. Never put a customer's address in this list. An empty value disables host routing. Use separate settings per deployment environment. Confirm that callbacks, normal sign-in and the homepage still work on every shared alias before attaching customer addresses.
3. Optionally set ENTERPRISE_LOGO_HOSTS before building to a comma-separated list of approved HTTPS image hostnames. This extends the site image policy for those hosts. Uploads require no extra host.
4. In the coordinator's White-label settings, enter a dedicated subdomain such as portal.example.org. Choose **Get TXT record**, add the displayed TXT record at _kitabuyetu.portal.example.org and choose **Verify DNS**. DNS editors may append the parent zone automatically. Verification uses an exact value. One pending address can coexist with one verified address. Successful verification replaces the previous address. The entry expires after 90 days. Keep the record and choose **Renew verification** before the expiry shown in East Africa Time. If verification expires, the welcome page stays offline until renewal succeeds. An expired address stays reserved until removed. If a previous tenant still holds the address, support must resolve ownership before releasing it.
5. Attach the verified hostname to the same Vercel project, follow the provider's DNS instructions and confirm HTTPS certificate issuance. The app does not modify DNS or provider resources. Keep the production deployment separate from staging. Use a fresh browser to check the host root, the canonical sign-in destination and the selected workspace for two different organisations. Confirm that an unverified host shows no customer branding, that the welcome page has no credentials form and that no customer-specific response is cached across hosts.
6. Repeat in production only after staging approval. Keep the shared sign-in link available. Recheck coverage, renewal and ownership at customer offboarding. DNS checks occur on verification and renewal, not on every visit.

## Kitabu Yetu-managed subdomain

To reserve the first Kitabu Yetu subdomain for a specific organisation, set
`ENTERPRISE_MANAGED_DOMAIN` to `hostname=organisation-uuid` in the appropriate
deployment environment. Use the exact lowercase hostname, with no spaces around
the equals sign. This setting enables routing for that address independently of
the general custom-domain configuration. Keep the hostname out of
`ENTERPRISE_PLATFORM_HOSTS` if general routing is enabled. The corporate
addresses and all other Kitabu Yetu subdomains remain reserved.
For additional organisations, set `ENTERPRISE_ADDITIONAL_DOMAINS` to a comma-separated list of hostname=organisation-uuid pairs. Keep the first mapping intact. Duplicate hostnames disable ownership resolution for that address.

Request and verify the address using the normal TXT flow in Enterprise White-label
settings. A platform super admin can also use Custom address in the assigned
organisation's Backoffice record. When repointing an existing public website,
verify the TXT record and the branded sign-in page on the canonical origin
before moving the Vercel hostname. Keep the previous Vercel project available
for rollback.

## Removal and rollback

Remove the address in the organisation settings, then detach it in Vercel and remove the corresponding DNS records. If necessary, support can detach the host at the provider immediately. Before disabling routing or rolling back the proxy, detach **all** customer hostnames from the shared project so they cannot render normal application routes. Retain the table and audit records. A downgrade suppresses white-label rendering without erasing stored settings.

## Optional public website

Apply migration 250 **before deploying this release**, including on environments with no published sites. The shared domain resolver reads the new table. No existing address is published automatically. Check the Premium+ plan, billing coverage, domain verification and HTTPS as above.

In Enterprise → White-label, save the logo and colour first. Open **Enterprise → Website CMS** to add a headline, a short introduction, a list or card layout and up to 30 events or webinars. Save draft keeps the previous published version visible. Preview uses inactive buttons. Publish replaces the staff welcome page on the organisation’s verified address. Staff sign-in remains on the canonical origin. The page retains the portal’s search engine exclusion. A replacement verified domain serves the same organisation’s published content.

- Enter start and end times in the editor device’s time zone. Public times display in East Africa Time. On page load, ongoing and upcoming events appear first. Ended events move to the archive with the optional recap link.
- Use approved public HTTPS destinations for registration, tickets and recaps. Never paste private meeting credentials. The linked provider handles registration, ticket issuance, capacity, payment and refunds.
- Enter the slug of a public Changi$ha campaign accepting donations. Confirm the beneficiary before publishing. This may be any active public campaign. Checkout opens on the canonical platform and the button disappears on subsequent page loads once donations close.
- In staging, verify draft privacy on a second organisation, check the public page on a phone and confirm the ticket destination changes to the recap after the event. Test a second editor’s stale save. Reload to obtain the current revision if that save is rejected.
- To withdraw the site, choose **Unpublish**. The saved draft remains available and the address returns to staff welcome. Keep the migration in place if rolling back the app.

### Client CMS access

Each organisation has one CMS at `/enterprise/website`. Use the existing individual staff invitation and sign-in flow. Only grant coordinator access to staff authorised to manage the wider enterprise workspace. There is no restricted content-only login in this release. Staff who serve multiple organisations must select the right workspace and verify the displayed organisation name before editing. Changes require active membership, coverage and white-label access. The signed-in organisation determines the site. The submitted ID and revision prevent saving to another workspace or overwriting a newer edit.

The dashboard reports verified address, saved revision, last save, pending changes and published content counts. It does not track visitors, purchases or WhatsApp conversations. Confirm the site actually loads over HTTPS after DNS verification.

1. Under **Content**, set the headline, introduction and optional campaign. Under **Events**, manage the public programme.
2. Under **Products & prices**, add up to 50 products, variants or services. Set KES prices to at most two decimal places. Host optional photos on an approved HTTPS image origin configured in ENTERPRISE_LOGO_HOSTS. Check the preview for blocked images.
3. Enter the organisation’s public WhatsApp number in international format. Confirm ownership before publishing. Leave it empty to disable enquiries. Unavailable items remain visible without an enquiry link. The link opens a prepared message. No order is recorded or payment collected by the website.
4. Preview and save a draft. Publishing applies all three sections. Confirm the live price and WhatsApp recipient without sending the message. Check another client’s CMS and site remain unchanged. The platform store, SaaS prices, subscriptions and ledger are independent.

## Websites purchased by groups

Apply migration 251 after the enterprise CMS migration. Under Admin → Groups, open the verified customer account and find **Website access**. Match the purchase or website ownership to that group before enabling it. Choose the unique hosted slug and optionally enter the client's existing HTTPS site address. Disable access from the same card when the website entitlement ends. The draft and order records remain available on reactivation.

The chairperson uses **Website manager** with their group sign-in and assigns roles to active group members. Administrators publish and unpublish. Editors save content and events. Store managers save product and price changes and manage order enquiries. Analysts can see publication status and counts. Only the chairperson assigns roles.

The hosted version is available at `/client-sites/<slug>` after publication. For an existing site, connect its templates to `/client-sites/<slug>/content` and render the published fields using its existing design. This feed is public. Empty results or a 404 mean the site is unpublished or disabled. Keep drafts, payments and staff credentials outside the public template.

The dashboard counts hosted page loads over 30 days. WhatsApp enquiries can be tracked by entering an order reference and status. Link clicks do not create orders.
