import { z } from 'zod/v3';

export const PROJECT_STATUS_LABELS = {
  planned: 'Planned',
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
} as const;

export const GroupProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
    budget: z.number().nonnegative().max(999_999_999_999.99).multipleOf(0.01),
    dueDate: z.string().date().nullable(),
    status: z.enum(['planned', 'active', 'on_hold', 'completed']),
  })
  .strict();

export type GroupProjectInput = z.infer<typeof GroupProjectSchema>;
export type GroupProject = Omit<GroupProjectInput, 'budget'> & { id: string; budget: string };
