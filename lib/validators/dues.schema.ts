import { z } from 'zod/v3';
const id = z.string().uuid();
const amount = z
  .string()
  .regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter a KES amount with up to two decimal places')
  .refine((s) => Number(s) > 0, 'Amount must be positive');
export const duesAction = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      rotary: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('project'), projectId: id, goal: amount }).strict(),
          z.object({ kind: z.enum(['subscription', 'fellowship', 'fine', 'happy_dollar']) }).strict(),
        ])
        .optional(),
      name: z.string().trim().min(2).max(100),
      amount,
      firstDue: z
        .string()
        .date()
        .refine((s) => s >= '1900-01-01' && s < '8800-01-01', 'Enter a date between 1900 and 8799'),
      cadence: z.enum(['once', 'monthly', 'quarterly', 'yearly']),
    })
    .strict(),
  z
    .object({ action: z.literal('guest'), requestId: id, planId: id, name: z.string().trim().min(1).max(100), amount })
    .strict(),
  z
    .object({
      action: z.literal('guestMatch'),
      pledgeId: id,
      receipt: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{8,20}$/),
      campaignId: id,
    })
    .strict(),
  z
    .object({
      action: z.literal('guestUndo'),
      pledgeId: id,
      donationId: id.nullable(),
      reason: z.string().trim().min(3).max(250),
    })
    .strict(),
  z.object({ action: z.literal('edit'), planId: id, amount, active: z.boolean() }).strict(),
  z
    .object({
      action: z.literal('issue'),
      planId: id,
      cycle: z.number().int().min(0).max(1200),
      membershipId: id.nullable(),
      expectedAmount: amount,
    })
    .strict(),
  z.object({ action: z.literal('void'), invoiceId: id, reason: z.string().trim().min(3).max(250) }).strict(),
  z.object({ action: z.literal('reverse'), matchId: id, reason: z.string().trim().min(3).max(250) }).strict(),
  z
    .object({
      action: z.literal('allocate'),
      requestId: id,
      contributionId: id,
      expectedAvailable: amount,
      lines: z
        .array(z.object({ invoiceId: id, amount }).strict())
        .min(1)
        .max(100)
        .refine((rows) => new Set(rows.map((r) => r.invoiceId)).size === rows.length, 'Duplicate invoice'),
    })
    .strict(),
]);
export type DuesAction = z.infer<typeof duesAction>;
