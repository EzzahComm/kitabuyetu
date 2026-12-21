import { DEFAULT_MIN_WITHDRAWAL_KES } from '@/types/enums';
import { z } from 'zod/v3';

export const CreateSettlementSchema = z.object({
  bankAccountId: z.string().uuid(),
  amount: z.number().min(DEFAULT_MIN_WITHDRAWAL_KES, `Minimum amount is KES ${DEFAULT_MIN_WITHDRAWAL_KES}`),
  notes: z.string().max(1000).optional(),
});
export type CreateSettlementPayload = z.input<typeof CreateSettlementSchema>;

export const SettlementActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('reject'), reason: z.string().min(5).max(500) }),
]);
export type SettlementActionInput = z.infer<typeof SettlementActionSchema>;
