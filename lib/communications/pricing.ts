import { z } from 'zod/v3';
import { sellingPriceCents } from '@/lib/messaging/whatsapp-cost-simulation';
import { ValidationError } from '@/lib/utils/errors';

export const category = z.enum(['utility', 'authentication', 'marketing']);
const integer = z.number().int().nonnegative().max(1000000000);
export const pricingRules = z
  .object({
    currency: z.enum(['USD', 'KES']),
    providerMicros: integer.positive(),
    fxVersion: z.string().trim().min(1).max(80),
    kesMicrosPerUnit: integer.positive(),
    directMills: integer.default(0),
    taxBps: integer.max(10000).default(0),
    minimumCents: integer.default(0),
    maximumCents: integer.positive(),
    method: z.enum(['fixed_price', 'fixed_markup', 'percentage_markup', 'target_margin']),
    value: integer,
    source: z.string().trim().min(5).max(240),
  })
  .strict();

export function calculatePrice(input: unknown) {
  const r = pricingRules.parse(input);
  if (r.currency === 'KES' && r.kesMicrosPerUnit !== 1000000) throw new ValidationError('KES must convert at par');
  const cost =
    (BigInt(r.providerMicros) * BigInt(r.kesMicrosPerUnit) + 999999999n) / 1000000000n + BigInt(r.directMills);
  const pricing =
    r.method === 'fixed_price' || r.method === 'fixed_markup'
      ? { method: r.method, cents: BigInt(r.value) }
      : { method: r.method, basisPoints: BigInt(r.value) };
  let net: bigint;
  try {
    net = sellingPriceCents({ pricing, landedCostMills: cost, minimumPriceCents: BigInt(r.minimumCents) });
  } catch {
    throw new ValidationError('Price below cost or invalid margin');
  }
  const tax = (net * BigInt(r.taxBps) + 9999n) / 10000n;
  if (net + tax > BigInt(r.maximumCents)) throw new ValidationError('Price exceeds the approved ceiling');
  return { unit: net + tax, tax, cost };
}
