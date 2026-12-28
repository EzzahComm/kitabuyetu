# KY-G001 / KY-G002: onboarding handoff and synthetic preview

Status: **isolated development / fixture only**. Source baseline:
`37adf0b4545ceab84646f4b9078185e788d54d61`. Do not enable new automation,
run payments, provision customers, issue quotations, or send communications
from this preview. It has no API route, scheduler, feature flag or persistence.

## Source-to-authority map

| Stage                | Existing authority and paths                                                                                                                                                                                                                                                                                                  | Missing / not authorized by this slice                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform acquisition | `enterprise_outreach_drafts`, review events, inbox, eligibility, `lib/services/enterprise-outreach-delivery.service.ts`, `app/api/admin/enterprise-outreach/route.ts`. Separately, the opportunity feed is not a customer lead registry.                                                                                      | No durable, authoritative platform lead-to-accepted-quotation mapping found. Outreach approval or a reply is not necessarily acceptance. Tenant CRM (`lib/services/crm.service.ts`) remains tenant-owned and must not become the platform prospect pool.    |
| Quotation            | `lib/billing/quotation.ts`, `lib/services/quotation.service.ts`, migrations 221/222, super-admin `app/api/admin/billing/documents/route.ts`. Immutable issued ID/details, optional explicit group OR organization link, free-text item labels, KES prices and validity. Issuance enqueues document delivery.                  | No structured product/cycle/recipient/payer/accepted-version evidence or acceptance state; never infer acceptance from a draft, issued number, PDF, price, email or matching customer name. A quote for an unlinked prospect does not establish an account. |
| Group identity       | `app/api/v1/auth/register/route.ts` and register_group RPC; membership/role/session checks in `lib/auth/middleware.ts`. Group signup product is intent, not paid access.                                                                                                                                                      | Resolve existing account through verified identity and explicit approved link. No registration merely to add a product.                                                                                                                                     |
| Three group products | `types/enums.ts`, billing plans/entitlements routes, `lib/auth/subscription-gate.ts`, `lib/billing/subscription-window.ts`, `lib/services/campaign-plan.service.ts`. Current product/tier and billing cycle are authoritative, not UI. Changi$ha alone does not open core product routes; campaign gate is separate.          | Preserve product-specific permission checks and expiry. Quote/free-text or a group grant is not an entitlement.                                                                                                                                             |
| Payment              | `lib/services/mpesa-stk.service.ts`, `lib/services/billing.service.ts#activateSubscriptionForPayment`: completed M-Pesa payment + same-group STK request and exact product/plan/amount, current rate, recorded cycle, row lock and unique payment ID. `findClaimablePayment` is a discovery path, not permission to activate. | No trusted payer/offer binding in issued quote; no automatic activation, renewal, discounts, complimentary plans, receipt substitution or replay of provider callbacks. `activatePlanWithoutPayment` is privileged, not a shortcut.                         |
| Enterprise           | `app/api/v1/auth/register-organization/route.ts`, `lib/services/organization-plan.service.ts`, `lib/services/enterprise-lifecycle.ts`, `lib/services/enterprise-billing.service.ts`. Organization plans, trial, payment, grace/read-only state independent of group products.                                                 | Never reset a trial or infer group entitlement from Enterprise. **Do not use getEnterpriseBilling for a read-only preview**: it issues due invoices before reading. Use existing coverage assertion and plan read under appropriate scoped authority.       |
| Staff/groups/grants  | `lib/auth/middleware.ts#withOrganizationAccess`, `lib/auth/organization-permissions.ts`, `lib/services/organization-group-links.service.ts`, membership and programme links. Existing group-link requires platform approval; active read/report grant distinct from payer, staff role or programme membership.                | Explicit role and grant reconciliation needed beyond this dry-run. No grant creation or auto-approval. Sponsor payer and cross-scope purchase require separately reviewed binding.                                                                          |
| Checklist            | `app/api/admin/organization/onboarding/route.ts`, `lib/services/customer-health.ts#getCustomerHealth`: applicable contact, lead, additional staff, first group, programme steps.                                                                                                                                              | Existing checklist is organizational setup evidence, not proof of product usage or success. Do not mark steps done automatically. Product-specific first-value milestones not integrated here.                                                              |
| Communications       | Existing notifications, SMS/WhatsApp consent, template and dispatch controls. Billing activation has a best-effort confirmation call.                                                                                                                                                                                         | No new send; in isolated integration fixture only, mock notifyMember and reject network fetch. A real activation is not a dry run.                                                                                                                          |

## Synthetic-only contract

`lib/billing/onboarding-preview.ts#previewSyntheticOnboarding` computes a
redacted replayable preview for a fixture, not an authoritative authorization
or live handoff. One quote represents **one** existing account (group OR
organization). Separate quotes may share a synthetic lead reference.
Inputs are explicit synthetic selections mapped one-to-one to quote lines,
accepted quote ID/date, exact same-account payer, and observed current
server-side access. The code does not create, read or persist data; a real
adapter would need validated acceptance and signed scope (not caller booleans),
authenticated owners, authoritative payer/payment verification and durable
version/dedup. The fixture mode label by itself confers no authority.

The restricted slice handles self-serve catalogue rates and explicit cycles;
custom terms, quantities other than one, negotiated tiers, sponsored payments,
unmapped lines, missing or expired quote, wrong scope, duplicate products or
ambiguous access observations block or require review. Existing access means
current entitlement and matching plan, **not** payment of the quotation or
renewal. Enterprise grace/read-only requires review. Changi$ha with no current
core product requires review (conservative onboarding policy, not a change
to the actual campaign gate). Preview is deterministic and returns only
quote ID, per-product plan and outcome or a closed reason; no contact data.

## Run only with a disposable local database

```bash
npm test -- --runInBand __tests__/unit/billing/onboarding-preview.test.ts
# Use CI/local disposable DATABASE_URL and least-privileged TENANT_DATABASE_URL
# set via the project test harness, with all current migrations applied.
npm run test:integration -- __tests__/integration/customer-onboarding-preview.test.ts
```

Never run against staging or production data: integration setup TRUNCATEs
fixture tenant tables. The integration test seeds synthetic completed STK
receipts and exercises the _existing_ activation service independently,
not from preview. It verifies two add-ons on one existing group, concurrent
replay, underpayment/wrong product/wrong group denial, real product gates,
separate Enterprise trial/setup checklist, no duplicated identity/invoice/grant,
stable preview and no outbound provider call. Mock notifications mean there
are no actual sends. Local app_tenant use must be explicitly configured.

## Next acceptance gate

Before any A2/production implementation: approve durable, versioned offer
acceptance design with genuine actor/owner/payer/terms authority; define
expiry/withdrawal, independent review, scoped product/organization linkage,
audit and idempotency. Prefer extension of existing quotation/approved
outreach/account services; prove necessity before adding a new relation or
migration. Once approved in development, test new and returning owners,
denied/revoked grant, sponsored/custom terms, unregistered prospects,
expired/trial/grace and actual payment callbacks in isolation. Do not
indiscriminately turn this preview into a live workflow. Actual onboarding
completion, time-to-value, acquisition cost and retention remain unmeasured.
