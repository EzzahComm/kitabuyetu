import { calculatePrice } from '@/lib/communications/pricing';
import { kenyaLaunchSimulation, simulateWhatsAppUsage } from '@/lib/messaging/whatsapp-cost-simulation';
const rule = {
  currency: 'USD',
  providerMicros: 22500,
  fxVersion: 'synthetic',
  kesMicrosPerUnit: 130000000,
  maximumCents: 500,
  method: 'fixed_price',
  value: 450,
  source: 'fixture',
};
it('retains fractional cents and enforces price protection', () => {
  expect(calculatePrice(rule)).toEqual({ unit: 450n, tax: 0n, cost: 2925n });
  expect(calculatePrice({ ...rule, method: 'target_margin', value: 3500, taxBps: 1000 }).unit).toBe(495n);
  expect(() => calculatePrice({ ...rule, value: 292 })).toThrow('below cost');
  expect(() => calculatePrice({ ...rule, value: 501 })).toThrow('ceiling');
  expect(() => calculatePrice({ ...rule, method: 'target_margin', value: 10000 })).toThrow();
});
it('reproduces the 340-message mix and 500-group annual projection', () => {
  const s = simulateWhatsAppUsage(kenyaLaunchSimulation, [
    { category: 'utility', count: 300n, outcome: 'billable' },
    { category: 'authentication', count: 30n, outcome: 'billable' },
    { category: 'marketing', count: 10n, outcome: 'billable' },
  ]);
  expect(s).toMatchObject({
    messages: 340n,
    revenueMills: 375000n,
    providerCostMills: 200850n,
    grossProfitMills: 174150n,
    grossMarginBasisPoints: 4644n,
  });
  expect(s.grossProfitMills * 500n * 12n).toBe(1044900000n);
});
