import { z } from 'zod/v3';
import type { ImpactIndicator } from './project-impact';

export const IMPACT_SHARING_FLAG = 'project_impact_sharing';
export const IMPACT_MAX_REPORT_ROWS = 2000;
export const ImpactReportRangeSchema = z
  .object({
    from: z.string().date(),
    to: z.string().date(),
  })
  .strict()
  .refine(({ from, to }) => {
    const days = (Date.parse(to) - Date.parse(from)) / 86400000;
    return days >= 0 && days <= 366;
  }, 'Select an ordered reporting period of at most 367 days.');
export type ImpactReportRange = z.infer<typeof ImpactReportRangeSchema>;

export interface ReportObservation {
  indicatorId: string;
  periodStart: string;
  periodEnd: string;
  value: string | null;
  reviewedAt: string;
}
export interface ImpactReportSeries {
  indicator: ImpactIndicator;
  observations: { periodStart: string; periodEnd: string; value: string | null }[];
  observed: number;
  missing: number;
  summary: string | null;
  lastPeriod: string | null;
}
export interface ImpactReport {
  project: { id: string; name: string };
  range: ImpactReportRange;
  generatedAt: string;
  lastReviewedAt: string | null;
  included: number;
  explicitMissing: number;
  series: ImpactReportSeries[];
}

/** Display exact decimal strings without converting to floating point. */
export function formatImpactDecimal(value: string): string {
  const [whole, fraction] = value.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction === undefined ? '' : '.' + fraction);
}

export function impactSummaryDisplay(series: ImpactReportSeries): string {
  if (series.summary !== null) return formatImpactDecimal(series.summary);
  if (!series.observations.length) return 'No approved observations';
  if (series.indicator.aggregation === 'non_additive')
    return series.observed ? 'Period-by-period (no total)' : 'All reported values missing';
  if (series.indicator.aggregation === 'latest') return 'Latest period missing';
  return 'All reported values missing';
}

// Exact fixed-point summation, never binary floating point for currency.
// A latest indicator reports the actual last approved period, even if missing.
function sumDecimal(values: string[]): string {
  let total = 0n;
  for (const value of values) {
    const sign = value.startsWith('-') ? -1n : 1n;
    const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
    total += sign * (BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0')));
  }
  const negative = total < 0n;
  const abs = negative ? -total : total;
  return (negative ? '-' : '') + (abs / 10000n).toString() + '.' + (abs % 10000n).toString().padStart(4, '0');
}

export function buildImpactReport(
  project: ImpactReport['project'],
  range: ImpactReportRange,
  indicators: ImpactIndicator[],
  rows: ReportObservation[],
  now: string,
): ImpactReport {
  const byIndicator = new Map<string, ReportObservation[]>();
  let lastReviewedAt: string | null = null;
  for (const row of rows) {
    const list = byIndicator.get(row.indicatorId) ?? [];
    list.push(row);
    byIndicator.set(row.indicatorId, list);
    if (!lastReviewedAt || Date.parse(row.reviewedAt) > Date.parse(lastReviewedAt)) lastReviewedAt = row.reviewedAt;
  }
  const series = indicators.map((indicator): ImpactReportSeries => {
    const points = (byIndicator.get(indicator.id) ?? []).sort(
      (a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.periodStart.localeCompare(b.periodStart),
    );
    const values = points.flatMap((p) => (p.value === null ? [] : [p.value]));
    const last = points.at(-1);
    return {
      indicator,
      observations: points.map(({ periodStart, periodEnd, value }) => ({ periodStart, periodEnd, value })),
      observed: values.length,
      missing: points.length - values.length,
      summary:
        indicator.aggregation === 'sum'
          ? values.length
            ? sumDecimal(values)
            : null
          : indicator.aggregation === 'latest'
            ? (last?.value ?? null)
            : null,
      lastPeriod: last?.periodEnd ?? null,
    };
  });
  return {
    project,
    range,
    generatedAt: now,
    lastReviewedAt,
    included: rows.length,
    explicitMissing: rows.filter((r) => r.value === null).length,
    series,
  };
}

// A sharing release contains only specifically selected summaries; not
// actor IDs, source labels, observations, locations, attachments or raw rows.
const releaseDecimal = z.string().regex(/^-?(0|[1-9]\d{0,15})(\.\d{1,4})?$/);
export const ImpactReleasePayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    range: ImpactReportRangeSchema,
    generatedAt: z.string().datetime(),
    lastReviewedAt: z.string().datetime(),
    indicators: z
      .array(
        z
          .object({
            code: z.string().regex(/^[a-z][a-z0-9_]{0,49}$/),
            version: z.number().int().min(1).max(10000),
            name: z.string().min(1).max(120),
            unit: z.string().min(1).max(40),
            aggregation: z.enum(['sum', 'latest']),
            summary: releaseDecimal,
            observed: z.number().int().min(1).max(IMPACT_MAX_REPORT_ROWS),
            missing: z.number().int().min(0).max(IMPACT_MAX_REPORT_ROWS),
            lastPeriod: z.string().date(),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict();
export type ImpactReleasePayload = z.infer<typeof ImpactReleasePayloadSchema>;

export const ImpactReleaseInputSchema = z
  .object({
    projectId: z.string().uuid(),
    range: ImpactReportRangeSchema,
    indicatorIds: z.array(z.string().uuid()).min(1).max(12),
    audience: z.enum(['partner', 'public']),
    organizationId: z.string().uuid().nullable(),
    privacyReviewed: z.literal(true),
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.audience === 'partner') !== (v.organizationId !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['organizationId'],
        message: 'Partner releases require one organization; public releases must not identify an organization.',
      });
    if (new Set(v.indicatorIds).size !== v.indicatorIds.length)
      ctx.addIssue({ code: 'custom', path: ['indicatorIds'], message: 'Select each indicator once.' });
  });
export type ImpactReleaseInput = z.infer<typeof ImpactReleaseInputSchema>;
export const ImpactReleaseActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('stage'), release: ImpactReleaseInputSchema }).strict(),
  z
    .object({
      action: z.literal('review'),
      projectId: z.string().uuid(),
      releaseId: z.string().uuid(),
      decision: z.enum(['approved', 'rejected']),
      privacyReviewed: z.literal(true),
    })
    .strict(),
  z.object({ action: z.literal('revoke'), projectId: z.string().uuid(), releaseId: z.string().uuid() }).strict(),
]);
export type ImpactReleaseAction = z.infer<typeof ImpactReleaseActionSchema>;
export interface ImpactRelease {
  id: string;
  audience: 'partner' | 'public';
  organizationId: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  createdBy: string;
  createdAt: string;
  reviewedAt: string | null;
  expiresAt: string;
  expired: boolean;
  payload: ImpactReleasePayload;
}

export function buildImpactRelease(report: ImpactReport, ids: string[]): ImpactReleasePayload {
  if (new Set(ids).size !== ids.length || !report.lastReviewedAt)
    throw new Error('Select distinct indicators with approved observations.');
  const selected = [...ids].sort().map((id) => {
    const row = report.series.find((s) => s.indicator.id === id);
    if (!row || row.summary === null || row.indicator.aggregation === 'non_additive' || !row.lastPeriod)
      throw new Error('Only indicators with a computed approved summary may be released.');
    const { code, version, name, unit, aggregation } = row.indicator;
    return {
      code,
      version,
      name,
      unit,
      aggregation,
      summary: row.summary,
      observed: row.observed,
      missing: row.missing,
      lastPeriod: row.lastPeriod,
    };
  });
  return ImpactReleasePayloadSchema.parse({
    schemaVersion: 1,
    range: report.range,
    generatedAt: report.generatedAt,
    lastReviewedAt: new Date(report.lastReviewedAt).toISOString(),
    indicators: selected,
  });
}
