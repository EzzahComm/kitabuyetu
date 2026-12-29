import { z } from 'zod/v3';

export const schemeFilter = z.union([
  z.literal('general'),
  z
    .string()
    .uuid()
    .transform((id) => id.toLowerCase()),
]);
const money = z.number().finite().max(999999999999.99).multipleOf(0.01);
export const schemeAction = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      name: z
        .string()
        .trim()
        .min(2)
        .max(80)
        .refine((name) => name.toLowerCase() !== 'general welfare', 'Choose a different scheme name'),
      constitution: z.string().trim().max(4000).default(''),
      waitingDays: z.number().int().min(0).max(3650).default(0),
      appeal: z.object({ target: money.positive(), deadline: z.string().date() }).strict().optional(),
      monthlyDue: money.nonnegative().default(0),
      approvalsRequired: z.union([z.literal(1), z.literal(2)]).default(1),
      minimumPaid: money.nonnegative(),
      benefitLimit: money.positive(),
    })
    .strict(),
  z
    .object({
      action: z.literal('reminders'),
      schemeId: z.string().uuid(),
      channel: z.enum(['off', 'sms', 'whatsapp']),
      template: z.string().uuid().optional(),
    })
    .strict(),
  z.object({ action: z.literal('allocate'), schemeId: z.string().uuid(), receiptId: z.string().uuid() }).strict(),
]);
export type SchemeAction = z.infer<typeof schemeAction>;
export type Scheme = {
  monthly_due: string;
  appeal_target: string | null;
  appeal_deadline: string | null;
  closed: boolean;
  waiting_days: number;
  constitution: string;
  policy_version: number;
  reminder_channel: string;
  eligible_from: string;
  waiting: boolean;
  approvals_required: number;
  id: string;
  name: string;
  minimum_paid: string;
  benefit_limit: string;
  member_paid: string;
};
