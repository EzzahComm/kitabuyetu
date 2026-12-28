/**
 * KY-G002: synthetic-only reconciliation of a structured onboarding handoff.
 *
 * The issued quotation has no authoritative acceptance/product mapping yet.
 * This is NOT that missing adapter, an authorization check, a checkout, or an
 * activation service. Never use these fixture observations to grant access.
 * No route, job, DB, provider, or model import; replay only computes a result.
 */
import { z } from 'zod/v3';
import { quotationSchema } from './quotation';
import { BILLING_CYCLES, BILLING_CYCLE_MONTHS, ORGANIZATION_PLAN_MONTHLY_FEES, PLAN_MONTHLY_FEES } from '@/types/enums';

const uuid = z.string().uuid();
const date = z.string().date();
const scope = z.object({ kind: z.enum(['group', 'organization']), id: uuid }).strict();
const product = z.enum(['kitabu_yetu', 'chama_reminder', 'changisha']);
const selfServe = z.enum(['starter', 'growth', 'premium']);
const groupPlan = z.enum(['starter', 'growth', 'premium', 'enterprise']);
const orgPlan = z.enum(['starter', 'growth', 'premium', 'premium_plus']);
const line = z.number().int().min(0).max(49);

const selection = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('group'), product, plan: selfServe, cycle: z.enum(BILLING_CYCLES), line }).strict(),
  z.object({ kind: z.literal('organization'), plan: selfServe, line }).strict(),
]);
const observation = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('group'),
      id: uuid,
      authorized: z.boolean(),
      // Already read through the current subscription window and tenant gate.
      active: z.array(z.object({ product, plan: groupPlan }).strict()).max(3),
    })
    .strict(),
  z
    .object({
      kind: z.literal('organization'),
      id: uuid,
      authorized: z.boolean(),
      plan: orgPlan.nullable(),
      coverage: z
        .enum(['trial', 'paid', 'complimentary', 'grace_period', 'read_only', 'awaiting_payment', 'unassigned'])
        .nullable(),
    })
    .strict(),
]);
const schema = z
  .object({
    mode: z.literal('synthetic_fixture'),
    asOf: date,
    quote: quotationSchema,
    acceptance: z
      .object({
        leadRef: uuid,
        quoteId: uuid,
        acceptedOn: date,
        scope,
        payer: scope,
        selections: z.array(selection).min(1).max(3),
      })
      .strict(),
    observed: observation,
  })
  .strict();

type Outcome =
  'existing_access' | 'awaiting_verified_payment' | 'review_existing_plan' | 'review_core_product' | 'review_coverage';
type Item = { product: string; plan: string; outcome: Outcome };

const sameScope = (a: z.infer<typeof scope>, b: z.infer<typeof scope>) => a.kind === b.kind && a.id === b.id;

export function previewSyntheticOnboarding(
  input: unknown,
):
  | { mode: 'synthetic_fixture'; status: 'blocked'; reason: string; items: [] }
  | { mode: 'synthetic_fixture'; status: 'preview'; quoteId: string; items: Item[] } {
  const blocked = (reason: string): { mode: 'synthetic_fixture'; status: 'blocked'; reason: string; items: [] } => ({
    mode: 'synthetic_fixture',
    status: 'blocked',
    reason,
    items: [],
  });
  const result = schema.safeParse(input);
  if (!result.success) return blocked('invalid_fixture');
  const { asOf, quote, acceptance: a, observed: o } = result.data;
  if (a.quoteId !== quote.id || !quote.account || !sameScope(quote.account, a.scope))
    return blocked('quotation_scope_mismatch');
  if (a.acceptedOn > asOf || a.acceptedOn > quote.validUntil || asOf > quote.validUntil)
    return blocked('quotation_date_invalid');
  // Scoped group/organization self-payer only. Sponsorship requires explicit
  // terms and a real payer-authority adapter, not an inferred group grant.
  if (!sameScope(a.scope, a.payer)) return blocked('payer_requires_review');
  if (!sameScope(a.scope, o) || !o.authorized) return blocked('scope_requires_review');
  if (a.selections.length !== quote.items.length || (o.kind === 'organization' && a.selections.length !== 1))
    return blocked('unmapped_quote_items');
  const keys = new Set<string>();
  const lines = new Set<number>();
  const items: Item[] = [];
  if (o.kind === 'group' && new Set(o.active.map((p) => p.product)).size !== o.active.length)
    return blocked('ambiguous_observation');
  for (const s of a.selections) {
    const key = s.kind === 'group' ? s.product : 'enterprise';
    const quoted = quote.items[s.line];
    if (s.kind !== o.kind || keys.has(key) || lines.has(s.line) || !quoted || quoted.quantity !== 1)
      return blocked('ambiguous_selection');
    const price =
      s.kind === 'group'
        ? PLAN_MONTHLY_FEES[s.product][s.plan] * BILLING_CYCLE_MONTHS[s.cycle]
        : ORGANIZATION_PLAN_MONTHLY_FEES[s.plan];
    // Free-text description/plan cannot establish a product mapping; the
    // explicit fixture selections above are essential. No discounts/custom
    // terms/setup fees are inferred from the PDF.
    if (Number(quoted.unitPrice) !== price) return blocked('quoted_rate_requires_review');
    keys.add(key);
    lines.add(s.line);
    let outcome: Outcome;
    if (s.kind === 'group' && o.kind === 'group') {
      const current = o.active.find((p) => p.product === s.product);
      const hasCore = o.active.some((p) => p.product !== 'changisha');
      outcome = current
        ? current.plan === s.plan
          ? 'existing_access'
          : 'review_existing_plan'
        : s.product === 'changisha' && !hasCore
          ? 'review_core_product'
          : 'awaiting_verified_payment';
    } else if (s.kind === 'organization' && o.kind === 'organization') {
      outcome =
        o.plan !== s.plan
          ? 'review_existing_plan'
          : o.coverage === 'paid' || o.coverage === 'trial' || o.coverage === 'complimentary'
            ? 'existing_access'
            : 'review_coverage';
    } else {
      return blocked('ambiguous_selection');
    }
    items.push({ product: key, plan: s.plan, outcome });
  }
  // Stable ordering; no raw quotation, names, addresses, receipt data or
  // customer-facing action. "Existing access" is not proof of offer payment.
  return {
    mode: 'synthetic_fixture',
    status: 'preview',
    quoteId: quote.id,
    items: items.sort((a, b) => a.product.localeCompare(b.product)),
  };
}
