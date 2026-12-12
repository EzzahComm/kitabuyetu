import {
  kenyaLaunchSimulation,
  simulateWhatsAppUsage,
  type SimulationRate,
} from '@/lib/messaging/whatsapp-cost-simulation';

it('reproduces the brief’s Kenya launch projection to the millishilling', () => {
  const groups = 500n;
  const members = groups * 30n;
  const result = simulateWhatsAppUsage(kenyaLaunchSimulation, [
    { category: 'utility', count: members * 8n, outcome: 'billable' },
    { category: 'marketing', count: members, outcome: 'billable' },
  ]);
  expect(result).toMatchObject({
    messages: 135_000n,
    revenueMills: 187_500_000n,
    providerCostMills: 106_275_000n,
    grossProfitMills: 81_225_000n,
    grossMarginBasisPoints: 4332n,
  });
  expect(result.grossProfitMills * 12n).toBe(974_700_000n);
});

it('does not charge free, incoming or confirmed nonbillable failures', () => {
  const result = simulateWhatsAppUsage(kenyaLaunchSimulation, [
    { category: 'utility', count: 2n, outcome: 'provider_free' },
    { category: 'service', count: 3n, outcome: 'incoming' },
    { category: 'marketing', count: 4n, outcome: 'confirmed_nonbillable_failure' },
  ]);
  expect(result).toMatchObject({ messages: 9n, revenueMills: 0n, providerCostMills: 0n, grossMarginBasisPoints: null });
});

it.each<[SimulationRate['pricing'], bigint]>([
  [{ method: 'fixed_markup', cents: 20n }, 3130n],
  [{ method: 'percentage_markup', basisPoints: 2000n }, 3510n],
  [{ method: 'target_margin', basisPoints: 3500n }, 4500n],
])('applies %p with upward rounding to cents', (pricing, revenueMills) => {
  const result = simulateWhatsAppUsage(
    {
      version: 'test',
      rates: {
        ...kenyaLaunchSimulation.rates,
        marketing: { pricing, landedCostMills: 2925n },
      },
    },
    [{ category: 'marketing', count: 1n, outcome: 'billable' }],
  );
  expect(result.revenueMills).toBe(revenueMills);
});

it('rejects a fixed tariff below landed cost', () => {
  expect(() =>
    simulateWhatsAppUsage(
      {
        version: 'test',
        rates: {
          ...kenyaLaunchSimulation.rates,
          marketing: { pricing: { method: 'fixed_price', cents: 292n }, landedCostMills: 2925n },
        },
      },
      [{ category: 'marketing', count: 1n, outcome: 'billable' }],
    ),
  ).toThrow(RangeError);
});
