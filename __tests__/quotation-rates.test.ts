import { quotationRates } from '@/lib/billing/quotation-rates';
import { quotationSchema } from '@/lib/billing/quotation';
import { ORGANIZATION_PLAN_MONTHLY_FEES, PLAN_MONTHLY_FEES } from '@/types/enums';

const rates = quotationRates.flatMap((group) => group.items);
const line = quotationSchema.shape.items.element;

it('keeps setup, monthly hosting and the two kinds of subscription distinct in a quotation', () => {
  expect(new Set(rates.map((rate) => rate.description)).size).toBe(rates.length);
  expect(rates).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ description: 'Website development', plan: 'one-time', unitPrice: '25000' }),
      expect.objectContaining({
        description: 'Managed website hosting and maintenance',
        plan: 'per month',
        unitPrice: '3000',
      }),
      expect.objectContaining({
        description: 'Enterprise Starter',
        unitPrice: String(ORGANIZATION_PLAN_MONTHLY_FEES.starter),
      }),
      expect.objectContaining({
        description: 'Kitabu Yetu Starter',
        unitPrice: String(PLAN_MONTHLY_FEES.kitabu_yetu.starter),
      }),
    ]),
  );
});

it('requires an explicit quote for negotiated plans and registrar costs instead of defaulting to zero', () => {
  const manual = rates.filter((item) => !line.safeParse({ ...item, quantity: 1 }).success);
  expect(manual.map((item) => item.description).sort()).toEqual(
    [
      'Domain purchase or renewal',
      'Enterprise Premium+',
      'Kitabu Yetu Enterprise',
      'Chama Reminder Enterprise',
      'Changi$ha Enterprise',
    ].sort(),
  );
  for (const item of manual) {
    expect(item.unitPrice).toBe('');
    expect(line.parse({ ...item, quantity: 1, unitPrice: '1200.25' }).unitPrice).toBe('1200.25');
  }
});
