import {
  buildImpactReport,
  formatImpactDecimal,
  impactSummaryDisplay,
  buildImpactRelease,
  ImpactReportRangeSchema,
  ImpactReleaseInputSchema,
  ImpactReleasePayloadSchema,
} from '@/lib/groups/project-impact-report';
import type { ImpactIndicator } from '@/lib/groups/project-impact';
const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const definition: ImpactIndicator = {
  id: id(1),
  code: 'sales',
  version: 1,
  name: 'Synthetic sales',
  definition: 'Aggregate sales only',
  unit: 'KES',
  cadence: 'monthly',
  aggregation: 'sum',
  target: null,
  ownerLabel: 'Officer',
};
const range = { from: '2026-01-01', to: '2026-12-31' };
const at = '2026-12-30T10:00:00.000Z';
const point = (indicatorId: string, periodStart: string, periodEnd: string, value: string | null) => ({
  indicatorId,
  periodStart,
  periodEnd,
  value,
  reviewedAt: at,
});
const make = () =>
  buildImpactReport(
    { id: id(100), name: 'Synthetic project' },
    range,
    [
      definition,
      { ...definition, id: id(2), version: 2 },
      { ...definition, id: id(3), code: 'participants', aggregation: 'non_additive' },
      { ...definition, id: id(4), code: 'balance', aggregation: 'latest' },
    ],
    [
      point(id(1), '2026-01-01', '2026-01-31', '999999999999.9999'),
      point(id(1), '2026-02-01', '2026-02-28', '0.0001'),
      point(id(1), '2026-03-01', '2026-03-31', null),
      point(id(2), '2026-04-01', '2026-04-30', '0'),
      point(id(3), '2026-01-01', '2026-01-31', '20'),
      point(id(4), '2026-01-01', '2026-01-31', '100'),
      point(id(4), '2026-02-01', '2026-02-28', null),
    ],
    at,
  );
describe('Approved project impact reporting', () => {
  it('preserves exact decimal digits and distinguishes non-additive observations from missing ones', () => {
    const report = make();
    expect(formatImpactDecimal('-9876543210123.4567')).toBe('-9,876,543,210,123.4567');
    expect(impactSummaryDisplay(report.series[0])).toBe('1,000,000,000,000.0000');
    expect(impactSummaryDisplay(report.series[2])).toBe('Period-by-period (no total)');
    expect(impactSummaryDisplay(report.series[3])).toBe('Latest period missing');
  });
  it('sums exact decimal data, separates versions, zero and missing', () => {
    const report = make();
    expect(report.series[0]).toMatchObject({ summary: '1000000000000.0000', observed: 2, missing: 1 });
    expect(report.series[1]).toMatchObject({ summary: '0.0000', observed: 1, missing: 0 });
    expect(report.explicitMissing).toBe(2);
  });
  it('does not sum unique participant counts or silently substitute older latest data', () => {
    const report = make();
    expect(report.series[2].summary).toBeNull();
    expect(report.series[3]).toMatchObject({ summary: null, lastPeriod: '2026-02-28' });
  });
  it('selects only approved computable summaries and strips all row/owner identifiers', () => {
    const release = buildImpactRelease(make(), [id(2), id(1)]);
    expect(release.indicators).toHaveLength(2);
    expect(release.indicators[0]).toEqual({
      code: 'sales',
      version: 1,
      name: 'Synthetic sales',
      unit: 'KES',
      aggregation: 'sum',
      summary: '1000000000000.0000',
      observed: 2,
      missing: 1,
      lastPeriod: '2026-03-31',
    });
    expect(JSON.stringify(release)).not.toContain('ownerLabel');
    expect(JSON.stringify(release)).not.toContain('observations');
    expect(JSON.stringify(release)).not.toContain(id(1));
    expect(() => buildImpactRelease(make(), [id(3)])).toThrow();
    expect(() => buildImpactRelease(make(), [id(4)])).toThrow();
    expect(() => buildImpactRelease(make(), [id(1), id(1)])).toThrow();
    expect(ImpactReleasePayloadSchema.safeParse({ ...release, owner: 'private' }).success).toBe(false);
  });
  it('bounds ranges and requires explicit audience and privacy review', () => {
    expect(ImpactReportRangeSchema.safeParse({ from: '2025-01-01', to: '2026-12-31' }).success).toBe(false);
    const valid = {
      projectId: id(100),
      range,
      indicatorIds: [id(1)],
      audience: 'partner',
      organizationId: id(9),
      privacyReviewed: true,
    };
    expect(ImpactReleaseInputSchema.safeParse(valid).success).toBe(true);
    expect(ImpactReleaseInputSchema.safeParse({ ...valid, organizationId: null }).success).toBe(false);
    expect(ImpactReleaseInputSchema.safeParse({ ...valid, audience: 'public' }).success).toBe(false);
    expect(ImpactReleaseInputSchema.safeParse({ ...valid, privacyReviewed: false }).success).toBe(false);
  });
});
