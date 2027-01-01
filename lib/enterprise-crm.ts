import { z } from 'zod/v3';

// Reuse the CRM table's existing vocabulary; no separate customer database.
export const crmContactTypes = [
  'lead',
  'donor',
  'partner_rep',
  'professional',
  'service_provider',
  'trainer',
  'media',
  'government',
  'lender',
  'insurer',
  'other',
] as const;
export const crmStages = ['draft', 'qualified', 'proposal', 'won', 'lost'] as const;
export type CrmStage = (typeof crmStages)[number];
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);
const organizationId = z.string().uuid();
export const crmRead = z
  .object({
    organizationId,
    contactId: z.string().uuid().optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();
export const crmAction = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('createContact'),
      organizationId,
      name: z.string().trim().min(1).max(200),
      contactType: z.enum(crmContactTypes),
      email: z.string().trim().email().max(254).optional(),
      phone: optionalText(30),
      notes: optionalText(2000),
    })
    .strict(),
  z
    .object({
      action: z.literal('createOpportunity'),
      organizationId,
      contactId: z.string().uuid(),
      title: z.string().trim().min(1).max(200),
      notes: optionalText(2000),
    })
    .strict(),
  z
    .object({
      action: z.literal('moveOpportunity'),
      organizationId,
      contactId: z.string().uuid(),
      opportunityId: z.string().uuid(),
      stage: z.enum(crmStages),
    })
    .strict(),
]);
export type CrmRead = z.infer<typeof crmRead>;
export type CrmAction = z.infer<typeof crmAction>;
export interface EnterpriseContact {
  id: string;
  name: string;
  contact_type: (typeof crmContactTypes)[number];
  email: string | null;
  phone: string | null;
  notes: string | null;
  marketing_opt_in: boolean;
}
export type EnterpriseContactListItem = Pick<EnterpriseContact, 'id' | 'name' | 'contact_type' | 'marketing_opt_in'>;
export interface EnterpriseOpportunity {
  id: string;
  contact_id: string;
  title: string;
  stage: CrmStage;
  notes: string | null;
}
export type CrmPage<T> = { items: T[]; hasNext: boolean };
