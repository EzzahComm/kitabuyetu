import {
  ORGANIZATION_PLAN_COPY,
  ORGANIZATION_PLAN_MONTHLY_FEES,
  PLAN_COPY,
  PLAN_MONTHLY_FEES,
  PRODUCT_LABEL,
  SELF_SERVE_PLANS,
  type SubscriptionProduct,
} from '@/types/enums';
import { ENTERPRISE_SETUP_SERVICES } from './enterprise-setup-services';

function monthlyRate(description: string, amount: number | null) {
  return {
    description,
    plan: 'per month',
    unitPrice: amount?.toString() ?? '',
    price: amount === null ? 'By agreement' : `KES ${amount.toLocaleString('en-KE')} per month`,
  };
}

// Copy the selected rate into the quote. An issued PDF must always use its saved terms.
export const quotationRates = [
  {
    label: 'Website and setup services',
    items: ENTERPRISE_SETUP_SERVICES.map(({ name, unit, amount, price }) => ({
      description: name,
      plan: unit,
      unitPrice: amount?.toString() ?? '',
      price,
    })),
  },
  {
    label: 'Enterprise subscriptions',
    items: ORGANIZATION_PLAN_COPY.map(({ type, label }) =>
      monthlyRate(`Enterprise ${label}`, type === 'premium_plus' ? null : ORGANIZATION_PLAN_MONTHLY_FEES[type]),
    ),
  },
  {
    label: 'Group subscriptions',
    items: (Object.keys(PLAN_COPY) as SubscriptionProduct[]).flatMap((product) =>
      PLAN_COPY[product].map(({ type, label }) =>
        monthlyRate(
          `${PRODUCT_LABEL[product]} ${label}`,
          SELF_SERVE_PLANS.includes(type) ? PLAN_MONTHLY_FEES[product][type] : null,
        ),
      ),
    ),
  },
];
