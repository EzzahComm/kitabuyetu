import { z } from 'zod/v3';
export const HrAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('assign'),
    ownerId: z.string().uuid().nullable(),
    nextAction: z.string().trim().max(300),
  }),
  z.object({ action: z.literal('approve'), kind: z.enum(['interview', 'offer', 'rejected', 'backlog']) }),
  z.object({ action: z.literal('reply') }),
  z.object({ action: z.literal('replay'), mailId: z.string().uuid(), confirmedUnsent: z.literal(true) }),
]);
export type HrActionInput = z.infer<typeof HrAction>;
