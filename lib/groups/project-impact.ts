import { z } from 'zod/v3';

export const IMPACT_OFFICERS = ['chairperson', 'secretary', 'treasurer'] as const;
export const IMPACT_FLAG = 'project_impact';
export const IMPACT_MAX_VALUES = 250;
export const IMPACT_MAX_LOCATIONS = 50;

// Fixed decimal strings keep exact values, and preserve a real zero separately
// from a missing (null) observation. No names, IDs or phone fields are accepted.
const decimal = z.string().regex(/^-?(0|[1-9]\d{0,11})(\.\d{1,4})?$/);
const code = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,49}$/);
const title = (max: number) => z.string().trim().min(1).max(max);
export const ImpactIndicatorSchema = z
  .object({
    code,
    version: z.number().int().min(1).max(10000),
    name: title(120),
    definition: title(500),
    unit: title(40),
    cadence: z.enum(['weekly', 'monthly', 'quarterly', 'annual', 'custom']),
    aggregation: z.enum(['sum', 'latest', 'non_additive']),
    target: decimal.nullable(),
    ownerLabel: title(80),
  })
  .strict();

const ImpactValueSchema = z
  .object({
    indicatorCode: code,
    indicatorVersion: z.number().int().min(1).max(10000),
    periodStart: z.string().date(),
    periodEnd: z.string().date(),
    value: decimal.nullable(),
    sourceRef: title(120),
  })
  .strict()
  .superRefine((row, ctx) => {
    const days = (Date.parse(row.periodEnd) - Date.parse(row.periodStart)) / 86400000;
    if (!Number.isFinite(days) || days < 0 || days > 366) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['periodEnd'],
        message: 'Reporting period must be ordered and at most 367 days.',
      });
    }
  });

const coordinate = (limit: number) =>
  z
    .number()
    .finite()
    .min(-limit)
    .max(limit)
    .refine(
      (v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 0.000001,
      'Use a rounded reference coordinate (at most three decimal places).',
    );
const ImpactLocationSchema = z
  .object({
    label: title(120),
    region: title(120),
    latitude: coordinate(90),
    longitude: coordinate(180),
    kind: z.enum(['activity_reference', 'community_reference', 'regional_reference']),
    precision: title(80),
    confidence: z.enum(['low', 'medium']),
    publicSourceUrl: z
      .string()
      .url()
      .max(500)
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === 'https:' && !url.username && !url.password;
        } catch {
          return false;
        }
      }, 'Use an HTTPS public reference URL.'),
    sourceRef: title(120),
  })
  .strict();

export const ImpactImportSchema = z
  .object({
    sourceLabel: title(160),
    sourceVersion: title(80),
    privacyReviewed: z.literal(true),
    values: z.array(ImpactValueSchema).max(IMPACT_MAX_VALUES),
    locations: z.array(ImpactLocationSchema).max(IMPACT_MAX_LOCATIONS),
  })
  .strict()
  .superRefine((batch, ctx) => {
    if (!batch.values.length && !batch.locations.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Add at least one observation or public-location reference.',
      });
    }
    const periods = new Map<string, { start: string; end: string }[]>();
    for (const [index, row] of batch.values.entries()) {
      const prior = periods.get(row.indicatorCode) ?? [];
      if (prior.some((p) => p.start <= row.periodEnd && p.end >= row.periodStart)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['values', index],
          message: 'Overlapping periods for the same indicator are not allowed, even across definition versions.',
        });
      }
      prior.push({ start: row.periodStart, end: row.periodEnd });
      periods.set(row.indicatorCode, prior);
    }
    const locations = new Set<string>();
    for (const [index, location] of batch.locations.entries()) {
      const key = JSON.stringify([location.label.toLowerCase(), location.region.toLowerCase()]);
      if (locations.has(key))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['locations', index],
          message: 'Duplicate location reference in this import.',
        });
      locations.add(key);
    }
  });

export const ImpactActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('indicator'), projectId: z.string().uuid(), indicator: ImpactIndicatorSchema }).strict(),
  z
    .object({
      action: z.literal('template'),
      projectId: z.string().uuid(),
      templateId: z.enum(['wein', 'water']),
      templateVersion: z.number().int().min(1).max(10000),
      confirmDefinitionsOnly: z.literal(true),
    })
    .strict(),
  z.object({ action: z.literal('stage'), projectId: z.string().uuid(), batch: ImpactImportSchema }).strict(),
  z
    .object({
      action: z.literal('review'),
      projectId: z.string().uuid(),
      importId: z.string().uuid(),
      decision: z.enum(['approved', 'rejected']),
    })
    .strict(),
]);
export type ImpactIndicatorInput = z.infer<typeof ImpactIndicatorSchema>;
export type ImpactImportInput = z.infer<typeof ImpactImportSchema>;
export type ImpactAction = z.infer<typeof ImpactActionSchema>;
export type ImpactIndicator = ImpactIndicatorInput & { id: string };
export interface ImpactImport {
  id: string;
  sourceLabel: string;
  sourceVersion: string;
  status: 'pending' | 'approved' | 'rejected';
  createdBy: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  valueCount: number;
  locationCount: number;
}
export interface ImpactValue {
  id: string;
  importId: string;
  indicatorId: string;
  periodStart: string;
  periodEnd: string;
  value: string | null;
  sourceRef: string;
  sourceLabel: string;
  sourceVersion: string;
  status: ImpactImport['status'];
}
export type ImpactLocation = z.infer<typeof ImpactLocationSchema> & {
  id: string;
  importId: string;
  status: ImpactImport['status'];
  sourceLabel: string;
  sourceVersion: string;
};
export interface ImpactPage {
  enabled: true;
  project: { id: string; name: string };
  indicators: ImpactIndicator[];
  imports: ImpactImport[];
  values: ImpactValue[];
  locations: ImpactLocation[];
  // Bounded private page. Never treat a partial slice as a project total.
  selectedImportId: string | null;
  page: number;
  hasNext: boolean;
}
