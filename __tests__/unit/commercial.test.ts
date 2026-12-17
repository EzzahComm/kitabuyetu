import { forecast, groupFit, organizationFit } from '@/lib/billing/commercial';

test('SMS bundle boundaries and overflow', () => {
  expect(groupFit('kitabu_yetu', 100)).toEqual({ tier: 'starter', extra: 0 });
  expect(groupFit('chama_reminder', 101).tier).toBe('growth');
  expect(groupFit('changisha', 301)).toEqual({ tier: 'premium', extra: 1 });
});
test('all organisation limits must fit', () => {
  expect(organizationFit(5, 2, 1)).toBe('starter');
  expect(organizationFit(6, 1, 1)).toBe('growth');
  expect(organizationFit(1, 6, 1)).toBe('premium');
  expect(organizationFit(500, 15, 10)).toBe('premium');
  expect(organizationFit(1, 1, 11)).toBeUndefined();
});
test('recurring example', () => {
  expect(forecast({ kitabu_yetu_growth: '1000' })?.recurring).toBe(300000);
});
test('only the fee is revenue and one-off sales do not recur', () => {
  expect(
    forecast({
      organization_starter: '1',
      chama_reminder_growth: '2',
      changisha_premium: '1',
      hosting: '101',
      withdrawals: '10000',
      messaging: '600',
      setup: '2000',
      direct: '2000',
      overhead: '3500',
    }),
  ).toEqual({
    recurring: 4000,
    fees: 400,
    usage: 1000,
    revenue: 7000,
    gross: 5000,
    operating: 1500,
    withoutSetup: -500,
  });
});
test.each(['-1', '0.1', 'Infinity', '1000001'])('rejects invalid counts %s', (v) =>
  expect(forecast({ kitabu_yetu_growth: v })).toBeNull(),
);
