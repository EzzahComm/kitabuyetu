export type WhatsAppCategory = 'utility' | 'authentication' | 'marketing' | 'service';

type PricingRule =
  | { method: 'fixed_price'; cents: bigint }
  | { method: 'fixed_markup'; cents: bigint }
  | { method: 'percentage_markup'; basisPoints: bigint }
  | { method: 'target_margin'; basisPoints: bigint };

export interface SimulationRate {
  pricing: PricingRule;
  landedCostMills: bigint;
  minimumPriceCents?: bigint;
}

export interface SimulationPriceBook {
  version: string;
  rates: Record<WhatsAppCategory, SimulationRate>;
}

interface SimulationVolume {
  category: WhatsAppCategory;
  count: bigint;
  outcome: 'billable' | 'provider_free' | 'incoming' | 'confirmed_nonbillable_failure';
}

// Kenya launch assumptions from the commercial brief. Amounts are in KES.
// Provider expenditure uses thousandths of a shilling to retain KES 2.925.
export const kenyaLaunchSimulation: SimulationPriceBook = {
  version: 'ke-launch-indicative-v1',
  rates: {
    utility: { pricing: { method: 'fixed_price', cents: 100n }, landedCostMills: 520n },
    authentication: { pricing: { method: 'fixed_price', cents: 100n }, landedCostMills: 520n },
    marketing: { pricing: { method: 'fixed_price', cents: 450n }, landedCostMills: 2925n },
    service: { pricing: { method: 'fixed_price', cents: 100n }, landedCostMills: 520n },
  },
};

const MILLS_PER_CENT = 10n;
const BASIS_POINTS = 10_000n;

function ceilDivide(amount: bigint, divisor: bigint): bigint {
  return (amount + divisor - 1n) / divisor;
}

export function sellingPriceCents(rate: SimulationRate): bigint {
  const { pricing, landedCostMills, minimumPriceCents = 0n } = rate;
  if (landedCostMills < 0n || minimumPriceCents < 0n) throw new RangeError('Negative costs or floors are invalid');
  const costFloor = ceilDivide(landedCostMills, MILLS_PER_CENT);
  const floor = minimumPriceCents > costFloor ? minimumPriceCents : costFloor;
  let price: bigint;
  switch (pricing.method) {
    case 'fixed_price':
      if (pricing.cents < floor) throw new RangeError('Fixed selling price is below the floor');
      return pricing.cents;
    case 'fixed_markup':
      if (pricing.cents < 0n) throw new RangeError('Negative markup is invalid');
      price = costFloor + pricing.cents;
      break;
    case 'percentage_markup':
      if (pricing.basisPoints < 0n) throw new RangeError('Negative markup is invalid');
      price = ceilDivide(landedCostMills * (BASIS_POINTS + pricing.basisPoints), BASIS_POINTS * MILLS_PER_CENT);
      break;
    case 'target_margin':
      if (pricing.basisPoints < 0n || pricing.basisPoints >= BASIS_POINTS)
        throw new RangeError('Invalid target margin');
      price = ceilDivide(landedCostMills * BASIS_POINTS, (BASIS_POINTS - pricing.basisPoints) * MILLS_PER_CENT);
      break;
  }
  return price > floor ? price : floor;
}

export function simulateWhatsAppUsage(priceBook: SimulationPriceBook, volumes: readonly SimulationVolume[]) {
  let messages = 0n;
  let revenueMills = 0n;
  let providerCostMills = 0n;
  for (const { category, count, outcome } of volumes) {
    if (count < 0n) throw new RangeError('Negative message volume is invalid');
    messages += count;
    if (outcome !== 'billable') continue;

    const rate = priceBook.rates[category];
    revenueMills += sellingPriceCents(rate) * MILLS_PER_CENT * count;
    providerCostMills += rate.landedCostMills * count;
  }
  const grossProfitMills = revenueMills - providerCostMills;
  return {
    version: priceBook.version,
    messages,
    revenueMills,
    providerCostMills,
    grossProfitMills,
    grossMarginBasisPoints: revenueMills === 0n ? null : (grossProfitMills * BASIS_POINTS) / revenueMills,
    markupBasisPoints: providerCostMills === 0n ? null : (grossProfitMills * BASIS_POINTS) / providerCostMills,
  };
}
