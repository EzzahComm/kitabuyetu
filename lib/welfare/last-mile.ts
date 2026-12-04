import { z } from 'zod/v3';

export const LAST_MILE_RELATIONSHIPS = [
  'Spouse',
  'Father-in-law',
  'Mother-in-law',
  'Child 1',
  'Child 2',
  'Child 3',
  'Child 4',
] as const;

export const SaveLastMileNominationSchema = z
  .object({
    revisionId: z.string().uuid().nullable(),
    nomineeNames: z.array(z.string().trim().min(1).max(120).nullable()).length(LAST_MILE_RELATIONSHIPS.length),
    primarySlot: z.number().int().min(1).max(LAST_MILE_RELATIONSHIPS.length),
  })
  .strict()
  .refine(({ nomineeNames, primarySlot }) => Boolean(nomineeNames[primarySlot - 1]), {
    path: ['primarySlot'],
    message: 'Select a relative whose full name you have entered.',
  });

export type SaveLastMileNomination = z.infer<typeof SaveLastMileNominationSchema>;

export interface LastMileNomination {
  revisionId: string;
  nomineeNames: (string | null)[];
  primarySlot: number;
}
