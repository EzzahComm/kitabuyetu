import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import type { NextRequest } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { PaymentRequiredError, ProductNotEntitledError } from '@/lib/utils/errors';
import type { AuthContext } from '@/types/api.types';
import type { SubscriptionProduct } from '@/types/enums';

/**
 * Platform-wide paid-subscription gate, scoped per product.
 *
 * Every plan is paid (migration 138 / PLAN_MONTHLY_FEES), so a group with no
 * active subscription is locked out of the product until it pays. Before this,
 * the only enforcement anywhere was `assertFeatureAccess` on the two import
 * routes plus reserve_sms_credits' own check — so an unpaid group kept full
 * access to contributions, loans, accounting and reports, and "no free plan"
 * meant nothing in practice.
 *
 * Migration 140 added a SECOND axis. A Chama Reminder group is a
 * communication-only product: register_group() gives it no chart of accounts,
 * so it has nothing to post journals against. Asking only "is this group paying
 * for anything" would let it straight into /api/v1/loans and /api/v1/accounting
 * and fail deep inside a posting template. The alternative — auditing every
 * downstream code path that assumes a general ledger exists — is unbounded, so
 * the check happens once, here, where every tenant route already passes.
 *
 * THE CARVE-OUTS ARE THE LOAD-BEARING PART. A lock that also blocks paying is
 * just an outage: a locked group must still be able to sign in, see what it
 * owes, get an STK prompt or the PayBill details, and have the resulting
 * payment activate its plan. Everything marked 'open' is required for that loop
 * to close — do not trim those without walking the pay-from-locked path end to
 * end.
 */

/**
 * What a route requires.
 *   'open'  — reachable with no subscription at all (the pay-from-locked path).
 *   'any'   — any active product. The shared surface both products use.
 *   product — that specific product must be active.
 */
export type RouteEntitlement = 'open' | 'any' | SubscriptionProduct;

/**
 * Anything not listed requires Kitabu Yetu. The default is deliberately the
 * CLOSED one, because the two failure modes are not symmetrical:
 *
 *   - A new Kitabu Yetu route added later with no entry here is correct with
 *     zero action. That is the overwhelmingly common case.
 *   - A new SHARED route added later with no entry 402s for Chama Reminder
 *     groups — loud, immediate, and found the first time the reminder portal
 *     opens it. One line to fix.
 *
 * The reverse default fails silently and dangerously: a group with no chart of
 * accounts quietly reaching /api/v1/dividends.
 */
export const DEFAULT_ENTITLEMENT: RouteEntitlement = 'kitabu_yetu';

/** Exported so the drift test can assert against the real policy. */
export const ENTITLEMENT_RULES: ReadonlyArray<readonly [string, RouteEntitlement]> = [
  // ── open: the pay-from-locked path ──────────────────────────────────────
  // Sign in, refresh a token, switch group, sign out. Without this a locked
  // user cannot reach the app at all.
  ['/api/v1/auth', 'open'],
  // See the plans and their prices, read entitlements, claim a completed
  // payment. A group with ZERO subscriptions has to reach this to render its
  // own subscribe page, which is why /billing/entitlements lives here too.
  ['/api/v1/billing', 'open'],
  // The website route checks its own purchased entitlement and active membership.
  ['/api/v1/website', 'open'],
  // Send the STK prompt, poll its status, and receive Safaricom's callback —
  // the actual act of paying.
  ['/api/v1/mpesa/stk-push', 'open'],
  ['/api/v1/mpesa/status', 'open'],
  ['/api/v1/mpesa/callback', 'open'],
  // The member's own self-service surface (goals, notifications, passbook,
  // wallet). Note there is no route at /api/v1/me itself.
  ['/api/v1/me', 'open'],
  // Cron, queue workers and provider webhooks run with no interactive user;
  // gating them would silently stop billing itself from working.
  ['/api/v1/workers', 'open'],
  ['/api/v1/webhooks', 'open'],
  ['/api/v1/daraja', 'open'],
  // The organization axis used to be listed here as 'open'. It has moved to
  // /api/admin/organization/* (backoffice audience), and this gate only ever
  // runs inside withAuth — the backoffice guards never call it — so a rule for
  // it would be dead. Organization access is a platform role, not a group
  // subscription, which is exactly why it never belonged behind this lock.

  // ── any active product: the shared surface ──────────────────────────────
  // This IS the Chama Reminder product surface. Both entries are shared rather
  // than chama_reminder-scoped on purpose: a Kitabu Yetu group must keep its
  // member list and SMS Centre, and birthday SMS has been a platform-wide job
  // since Phase 1, so its views belong to both products.
  ['/api/v1/welfare', 'welfare_yetu'],
  ['/api/v1/members', 'any'],
  ['/api/v1/sms', 'any'],
];

/** Roles that are never subject to a tenant's billing state. */
const EXEMPT_ROLES: readonly string[] = ['super_admin', 'support'];

/**
 * Segment-aware prefix match. `startsWith` alone is wrong here and was wrong in
 * production: '/api/v1/me' matched BOTH '/api/v1/members' and '/api/v1/meetings'
 * by raw string prefix, so migration 139's lock never covered either of them —
 * an unpaid group kept full access to the member list and to member creation.
 *
 * A prefix must match a whole path segment: exactly the prefix, or the prefix
 * followed by '/'.
 */
function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '/');
}

/**
 * Resolve what a path requires. LONGEST match wins, not first match, so list
 * order in ENTITLEMENT_RULES is never load-bearing and a later entry cannot be
 * silently shadowed by an earlier, shorter one.
 */
export function requiredEntitlement(path: string): RouteEntitlement {
  let best = DEFAULT_ENTITLEMENT;
  let bestLen = -1;
  for (const [prefix, requirement] of ENTITLEMENT_RULES) {
    if (matchesPrefix(path, prefix) && prefix.length > bestLen) {
      best = requirement;
      bestLen = prefix.length;
    }
  }
  return best;
}

// Read live on every decision so expiration and renewal apply across instances.
async function loadActiveProducts(groupId: string): Promise<Set<SubscriptionProduct>> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<{ product: SubscriptionProduct }>(
      `SELECT DISTINCT product FROM subscriptions s
       WHERE s.group_id = $1 AND s.status IN ('active', 'trial') AND ${inSubscriptionWindow}`,
      [groupId],
    );
    return new Set(rows.map((r) => r.product));
  });
}

/**
 * Throws when this group cannot reach this route:
 *   402 PAYMENT_REQUIRED     — holds no active subscription at all.
 *   402 PRODUCT_NOT_ENTITLED — is paying, but not for this product.
 *
 * Both are 402 because both are entitlement/payment conditions with the same
 * remedy (pay). They carry different codes so the client can send a Kitabu
 * Yetu user to /billing and a Chama Reminder user to their own subscribe page.
 * 403 would be wrong: it collides with requirePermission's ForbiddenError and
 * would read as an RBAC bug in triage.
 *
 * Does NOT fail open on a database error: that path throws, and a request that
 * cannot establish entitlement must not be served as though it had one.
 *
 * This cannot move to proxy.ts — that runs on the edge runtime with no `pg` —
 * which is why it hangs off withAuth instead.
 */
export async function assertSubscriptionActive(req: NextRequest, auth: AuthContext): Promise<void> {
  const path = req.nextUrl.pathname;

  return assertEntitlement(auth, requiredEntitlement(path));
}

export async function assertEntitlement(auth: AuthContext, required: RouteEntitlement): Promise<void> {
  if (required === 'open') return;
  if (EXEMPT_ROLES.includes(auth.role)) return;

  // Changi$ha is an add-on to a group's own product: holding it alone does not open the member list or
  // SMS Centre, so 'any' means any CORE product.
  const holdsCore = (products: ReadonlySet<SubscriptionProduct>): boolean =>
    products.has('kitabu_yetu') || products.has('chama_reminder') || products.has('welfare_yetu');
  const satisfies = (products: ReadonlySet<SubscriptionProduct>): boolean =>
    products.size > 0 &&
    (required === 'any'
      ? holdsCore(products)
      : products.has(required) || (required === 'welfare_yetu' && products.has('kitabu_yetu')));

  const products = await loadActiveProducts(auth.groupId);

  if (products.size === 0 || (required === 'any' && !holdsCore(products))) {
    throw new PaymentRequiredError('This group has no active subscription. Choose a plan and pay to restore access.');
  }
  if (!satisfies(products)) {
    throw new ProductNotEntitledError(required as SubscriptionProduct);
  }
}
