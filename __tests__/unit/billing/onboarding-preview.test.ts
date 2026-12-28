import { previewSyntheticOnboarding } from '@/lib/billing/onboarding-preview';
import { PLAN_MONTHLY_FEES, ORGANIZATION_PLAN_MONTHLY_FEES } from '@/types/enums';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { kind: 'group', id: id(1) };
const fixture = () => ({
  mode: 'synthetic_fixture',
  asOf: '2026-12-28',
  quote: {
    id: id(2),
    account: scope,
    client: 'Fixture',
    email: 'fixture@example.invalid',
    validUntil: '2027-01-02',
    terms: 'Synthetic only',
    items: [
      {
        description: 'Bookkeeper',
        plan: 'Starter',
        quantity: 1,
        unitPrice: String(PLAN_MONTHLY_FEES.kitabu_yetu.starter),
      },
      {
        description: 'Reminder',
        plan: 'Starter',
        quantity: 1,
        unitPrice: String(PLAN_MONTHLY_FEES.chama_reminder.starter),
      },
    ],
  },
  acceptance: {
    leadRef: id(3),
    quoteId: id(2),
    acceptedOn: '2026-12-28',
    scope,
    payer: scope,
    selections: [
      { kind: 'group', product: 'kitabu_yetu', plan: 'starter', cycle: 'monthly', line: 0 },
      { kind: 'group', product: 'chama_reminder', plan: 'starter', cycle: 'monthly', line: 1 },
    ],
  },
  observed: { ...scope, authorized: true, active: [{ product: 'kitabu_yetu', plan: 'starter' }] },
});
const orgFixture = () => {
  const f = fixture(),
    org = { kind: 'organization', id: id(4) };
  return {
    ...f,
    quote: {
      ...f.quote,
      account: org,
      items: [
        {
          description: 'Enterprise',
          plan: 'Starter',
          quantity: 1,
          unitPrice: String(ORGANIZATION_PLAN_MONTHLY_FEES.starter),
        },
      ],
    },
    acceptance: {
      ...f.acceptance,
      scope: org,
      payer: org,
      selections: [{ kind: 'organization', plan: 'starter', line: 0 }],
    },
    observed: { ...org, authorized: true, plan: 'starter', coverage: 'trial' },
  };
};

describe('synthetic-only onboarding preview', () => {
  it('reconciles both selected products, stable under repeat and selection order', () => {
    const f = fixture();
    const result = previewSyntheticOnboarding(f);
    expect(result).toEqual({
      mode: 'synthetic_fixture',
      status: 'preview',
      quoteId: id(2),
      items: [
        { product: 'chama_reminder', plan: 'starter', outcome: 'awaiting_verified_payment' },
        { product: 'kitabu_yetu', plan: 'starter', outcome: 'existing_access' },
      ],
    });
    expect(previewSyntheticOnboarding(f)).toEqual(result);
    f.acceptance.selections.reverse();
    expect(previewSyntheticOnboarding(f)).toEqual(result);
    expect(JSON.stringify(result)).not.toContain(f.quote.email);
  });
  it('does not infer missing product from another active product or upgrade a different plan', () => {
    const f = fixture();
    f.observed.active = [{ product: 'kitabu_yetu', plan: 'premium' }];
    expect(previewSyntheticOnboarding(f)).toMatchObject({
      items: [
        { product: 'chama_reminder', outcome: 'awaiting_verified_payment' },
        { product: 'kitabu_yetu', outcome: 'review_existing_plan' },
      ],
    });
  });
  it.each([
    [
      'invalid_fixture',
      (f: ReturnType<typeof fixture>) => {
        f.mode = 'live';
      },
    ],
    [
      'quotation_scope_mismatch',
      (f) => {
        f.acceptance.quoteId = id(9);
      },
    ],
    [
      'quotation_scope_mismatch',
      (f) => {
        f.quote.account = { kind: 'group', id: id(9) };
      },
    ],
    [
      'quotation_date_invalid',
      (f) => {
        f.asOf = '2027-01-03';
      },
    ],
    [
      'quotation_date_invalid',
      (f) => {
        f.acceptance.acceptedOn = '2027-01-01';
      },
    ],
    [
      'payer_requires_review',
      (f) => {
        f.acceptance.payer = { kind: 'organization', id: id(4) };
      },
    ],
    [
      'scope_requires_review',
      (f) => {
        f.observed.id = id(9);
      },
    ],
    [
      'scope_requires_review',
      (f) => {
        f.observed.authorized = false;
      },
    ],
    [
      'unmapped_quote_items',
      (f) => {
        f.acceptance.selections.pop();
      },
    ],
    [
      'ambiguous_selection',
      (f) => {
        f.acceptance.selections[1].line = 0;
      },
    ],
    [
      'ambiguous_selection',
      (f) => {
        f.acceptance.selections[1].product = 'kitabu_yetu';
      },
    ],
    [
      'ambiguous_selection',
      (f) => {
        f.quote.items[1].quantity = 2;
      },
    ],
    [
      'ambiguous_observation',
      (f) => {
        f.observed.active.push({ product: 'kitabu_yetu', plan: 'growth' });
      },
    ],
    [
      'quoted_rate_requires_review',
      (f) => {
        f.quote.items[1].unitPrice = '0';
      },
    ],
    [
      'invalid_fixture',
      (f) => {
        f.acceptance.selections[1].plan = 'enterprise';
      },
    ],
  ] as [string, (f: ReturnType<typeof fixture>) => void][])('blocks %s', (reason, mutate) => {
    const f = fixture();
    mutate(f);
    expect(previewSyntheticOnboarding(f)).toEqual({ mode: 'synthetic_fixture', status: 'blocked', reason, items: [] });
  });
  it('requests core-product review for Changi$ha without a current core product', () => {
    const f = fixture();
    f.acceptance.selections[1].product = 'changisha';
    f.quote.items[1].unitPrice = String(PLAN_MONTHLY_FEES.changisha.starter);
    f.observed.active = [];
    expect(previewSyntheticOnboarding(f)).toMatchObject({
      items: [
        { product: 'changisha', outcome: 'review_core_product' },
        { product: 'kitabu_yetu', outcome: 'awaiting_verified_payment' },
      ],
    });
  });
  it('uses current catalogue and quoted cycle, not the monthly rate for six months', () => {
    const f = fixture();
    f.acceptance.selections[0].cycle = 'biannual';
    expect(previewSyntheticOnboarding(f)).toMatchObject({ status: 'blocked', reason: 'quoted_rate_requires_review' });
    f.quote.items[0].unitPrice = String(PLAN_MONTHLY_FEES.kitabu_yetu.starter * 6);
    expect(previewSyntheticOnboarding(f)).toMatchObject({ status: 'preview' });
  });
  it('keeps Enterprise coverage distinct and does not promise access for grace/read-only', () => {
    const f = orgFixture();
    expect(previewSyntheticOnboarding(f)).toMatchObject({
      items: [{ product: 'enterprise', outcome: 'existing_access' }],
    });
    for (const coverage of ['grace_period', 'read_only', 'awaiting_payment', 'unassigned']) {
      f.observed.coverage = coverage;
      expect(previewSyntheticOnboarding(f)).toMatchObject({
        items: [{ product: 'enterprise', outcome: 'review_coverage' }],
      });
    }
    f.observed.plan = 'premium_plus';
    expect(previewSyntheticOnboarding(f)).toMatchObject({
      items: [{ product: 'enterprise', outcome: 'review_existing_plan' }],
    });
  });
  it('rejects cross-scope product selection and absent acceptance', () => {
    const f = orgFixture();
    const groupItem = fixture().acceptance.selections[0];
    expect(
      previewSyntheticOnboarding({ ...f, acceptance: { ...f.acceptance, selections: [groupItem] } }),
    ).toMatchObject({ status: 'blocked', reason: 'ambiguous_selection' });
    expect(previewSyntheticOnboarding({ ...f, acceptance: undefined })).toMatchObject({
      status: 'blocked',
      reason: 'invalid_fixture',
    });
  });
});
