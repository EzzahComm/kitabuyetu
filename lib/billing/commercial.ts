import {
  CHANGISHA_PRICING,
  ORGANIZATION_PLAN_FEATURES,
  ORGANIZATION_PLAN_MONTHLY_FEES,
  PLAN_MONTHLY_FEES,
  PLAN_SMS_ALLOWANCE,
  PRODUCT_LABEL,
  type SubscriptionProduct,
} from '@/types/enums';

export const tiers = ['starter', 'growth', 'premium'] as const;
export const products = { ...PRODUCT_LABEL, organization: 'Enterprise' };
export type Product = keyof typeof products;
export type Tier = (typeof tiers)[number];

export function monthly(product: Product, tier: Tier) {
  return product === 'organization' ? ORGANIZATION_PLAN_MONTHLY_FEES[tier] : PLAN_MONTHLY_FEES[product][tier];
}

export function groupFit(product: SubscriptionProduct, sms: number) {
  const allowance = PLAN_SMS_ALLOWANCE[product];
  const tier = tiers.find((t) => allowance[t] >= sms) ?? 'premium';
  return { tier, extra: Math.max(0, sms - allowance[tier]) };
}

export function organizationFit(groups: number, staff: number, programs: number) {
  return tiers.find((t) => {
    const f = ORGANIZATION_PLAN_FEATURES[t];
    return (
      (f.maxLinkedGroups === null || groups <= f.maxLinkedGroups) &&
      (f.maxStaff === null || staff <= f.maxStaff) &&
      (f.maxFundingPrograms === null || programs <= f.maxFundingPrograms)
    );
  });
}

export const assumptions = {
  withdrawals: 'Eligible Changi$ha withdrawals',
  messaging: 'Paid SMS and WhatsApp sales',
  hosting: 'Recurring hosting and custom contracts',
  setup: 'One-off website and setup sales',
  direct: 'Direct costs including bundled messages and payment fees',
  overhead: 'Monthly operating expenses',
};
export const lines = (Object.keys(products) as Product[]).flatMap((product) =>
  tiers.map((tier) => ({ product, tier, key: product + '_' + tier, price: monthly(product, tier) })),
);
export function forecast(inputs: Record<string, string>, baseline?: ReturnType<typeof snapshotMetrics>) {
  const value = (key: string) => Number(inputs[key] ?? 0);
  for (const key of Object.keys(inputs)) {
    const n = value(key);
    if (!Number.isSafeInteger(n) || n < 0 || n > (key in assumptions ? 1e10 : 1e6)) return null;
  }
  const subscriptions = lines.reduce((sum, l) => sum + l.price * value(l.key), 0);
  const recurring = (baseline?.recurring ?? 0) + subscriptions + value('hosting');
  const fees = Math.round(value('withdrawals') * CHANGISHA_PRICING.platformFeePct) / 100;
  const usage = (baseline?.usage ?? 0) + fees + value('messaging');
  const revenue = recurring + usage + value('setup');
  const gross = revenue - (baseline?.knownCost ?? 0) - value('direct');
  const operating = gross - value('overhead');
  return { recurring, fees, usage, revenue, gross, operating, withoutSetup: operating - value('setup') };
}

export function snapshotMetrics(s: import('@/lib/services/commercial-snapshot').Snapshot) {
  const recurring = Number(s.groups) + Number(s.organizations);
  const receipts = Number(s.subscriptions) + Number(s.invoices) + Number(s.topups) + Number(s.enterprise);
  const knownCost = Number(s.sms_cost) + Number(s.wa_cost);
  const complete =
    s.organizations != null &&
    s.enterprise != null &&
    s.wa_net != null &&
    s.wa_cost != null &&
    Number(s.unpriced) === 0;
  const usage = Number(s.fees) + Number(s.wa_net);
  return {
    recurring,
    receipts,
    knownCost,
    complete,
    usage,
    afterMessaging: complete ? receipts + usage - knownCost : null,
  };
}
