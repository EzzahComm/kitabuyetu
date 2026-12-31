# Jessy Trends — Enterprise onboarding preview

This dedicated, pre-launch website covers fashion, marketing and humanitarian work. It uses the existing Kitabu Yetu Enterprise CMS as the source of truth for public catalogue entries, prices, events, the approved WhatsApp contact and one active Changi$ha campaign. It is not an operational store: orders, stock control, fitting bookings and merchant checkout remain unimplemented. Design copy and AI-generated stock-style imagery are illustrative and require client approval; do not present them as actual collections or projects.

## Local preview

```sh
node --test sites/jessy-trends/tests/*.test.mjs
python3 -m http.server 8080 --directory sites/jessy-trends/public
```

Open `http://localhost:8080/`. In local preview the content feed is unavailable by default, so no sample products or payment buttons are shown. The preview status bar and noindex directives are retained until explicit launch approval.

## Complimentary onboarding (platform backoffice)

1. Search **Admin → Organizations** for `Jessy Trends` and verified registration/contact evidence. Resolve duplicates before creating a record. Do not use a group registration to create an Enterprise client.
2. Create as `other` (fashion and social enterprise); use the client-confirmed contact details from the private onboarding record. Assign `premium_plus`, `monthlyFee: 0`, `maxLinkedGroups: null`, `maxStaff: null`, `maxFundingPrograms: null`, `smsAllowanceIncluded: 0`, `supportTier: priority_plus`. Notes: ongoing complimentary coverage; consumption and provider fees separate. The existing plan service grants white-label and advanced reports; a zero fee remains complimentary after any initial standard trial metadata expires. Confirm the Billing page reflects this.
3. The designated lead/coordinator must have an independently confirmed email and mobile number. Use the existing staff invitation flow; do not create a placeholder mobile or password. The current invitation requires both email and phone verification. Confirm the account accepts the invitation and its workspace name and permissions are correct. Keep contact details, IDs and tokens out of source control.
4. Save organization branding and the website CMS draft. Confirm the logo, photos, public business contact, catalogue, prices and any campaign beneficiary with the client before Publish. Set the owner-approved public hostname; obtain and verify its TXT challenge through the existing Enterprise domain registry. The client site can stay on its independent Vercel project; do **not** attach the same hostname to the central Kitabu Yetu project. Keep the verification TXT record and renew within 90 days.
5. Only after staging tests, configure `ENTERPRISE_EXTERNAL_SITE_DOMAINS` on the central app with `hostname=organization-uuid` for this verified organization. Keep any existing mappings intact. The endpoint rejects unconfigured hosts, drafts, expired domain proofs, inactive organizations, missing Premium+ entitlement and wrong organization pins. Do not configure any UUID by guessing or name matching alone. See [external site feed](../../docs/integrations/EXTERNAL-CLIENT-WEBSITES.md).
6. Build a protected preview in a new Vercel project with root `sites/jessy-trends`, framework Other, output `public`, no install/build command. The fixed `/api/content` rewrite points to the central published-only route. Use a separate staging target/rewrite for synthetic data, never a production organization in a test fixture. Check both preview and canonical sign-in paths. The proposed public DNS hostname is `jessytrends.ezzahcomm.co.ke`. Confirm ownership, availability and HTTPS first. No live DNS changes are included in this PR.
7. Verify approved real imagery and content; confirm mobile/desktop navigation, linked CMS publish/unpublish, no cross-organization data, correct public WhatsApp recipient, no private contact data, live event and campaign destinations. Keep Google indexing disabled until the operator and client approve launch.

## Functional scope

- Existing Enterprise modules: staff access, white-label, group-link approvals, programmes, funding, disbursements, reporting, communications, audit, and optional approved group product entitlements.
- Existing CMS: saved draft and published revision, catalogue, price, availability, contact, external event links, one public donation campaign. The public site shows only published content. An enquiry opens WhatsApp; it is not an order or payment.
- Follow-up reusable Enterprise modules: private customer/lead records, order and inventory management, sizing and fittings, sales quotations, bookings, consent-aware marketing, and commerce reconciliation. Separate commercial sales records from humanitarian project income and restricted funds. Keep merchant payment collection, automatic booking confirmation and fulfilment disabled until authorization, sandbox tests and reconciliation are complete.

## Offboarding and safety

Unpublish the Enterprise site or remove its opt-in mapping to stop public content reads on the next request. Revoke staff access through Kitabu Yetu, preserve audit/financial records, and detach the independent website hostname using the approved provider process. No credentials, private data or financial mutations are held by this frontend.
