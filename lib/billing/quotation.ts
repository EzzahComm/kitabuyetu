import { z } from 'zod/v3';

export const quotationSchema = z.object({
  id: z.string().uuid(),
  account: z.object({ kind: z.enum(['group', 'organization']), id: z.string().uuid() }).optional(),
  client: z.string().trim().min(1).max(150),
  email: z.string().trim().email().max(254),
  validUntil: z.string().date(),
  terms: z.string().trim().max(2000),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(255),
        plan: z.string().trim().max(40),
        quantity: z.number().int().min(1).max(10000),
        unitPrice: z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter a KES rate with up to two decimal places'),
      }),
    )
    .min(1)
    .max(50),
});
export type QuotationInput = z.infer<typeof quotationSchema>;
