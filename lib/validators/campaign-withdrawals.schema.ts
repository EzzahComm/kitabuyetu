import { DEFAULT_MIN_WITHDRAWAL_KES } from '@/types/enums';
import { z } from 'zod/v3';

export const RequestWithdrawalSchema = z.object({
  grossAmount: z.number().min(DEFAULT_MIN_WITHDRAWAL_KES, `Minimum amount is KES ${DEFAULT_MIN_WITHDRAWAL_KES}`),
});
export type RequestWithdrawalPayload = z.input<typeof RequestWithdrawalSchema>;

export const WithdrawalActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }),
  z.object({ action: z.literal('reject'), reason: z.string().min(5).max(500) }),
]);
export type WithdrawalActionInput = z.infer<typeof WithdrawalActionSchema>;
