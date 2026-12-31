import { ImpactImportSchema, ImpactIndicatorSchema } from '@/lib/groups/project-impact';
import { impactRowsFromCsv, IMPACT_CSV_HEADER } from '@/lib/groups/project-impact-csv';
import { impactImportDigest, impactEligibleRole, projectImpactEnabled } from '@/lib/services/project-impact.service';
import type { ImpactImportInput } from '@/lib/groups/project-impact';
import type { PoolClient } from 'pg';

jest.mock('@/lib/db', () => ({ withDb: jest.fn(), withTransaction: jest.fn() }));
jest.mock('@/lib/services/feature-flags.service', () => ({ isFeatureEnabled: jest.fn(async () => true) }));

const record = {
  indicatorCode: 'sales',
  indicatorVersion: 1,
  periodStart: '2026-01-01',
  periodEnd: '2026-01-31',
  value: '0' as string | null,
  sourceRef: 'Monthly aggregate',
};
const location = {
  label: 'Example town',
  region: 'Example county',
  latitude: 0.123,
  longitude: 34.123,
  kind: 'community_reference' as const,
  precision: 'Town reference',
  confidence: 'low' as const,
  publicSourceUrl: 'https://example.org/map',
  sourceRef: 'Public reference',
};
const batch: ImpactImportInput = {
  sourceLabel: 'Synthetic test',
  sourceVersion: 'one',
  privacyReviewed: true,
  values: [record],
  locations: [location],
};

describe('Project Impact import boundary', () => {
  it('distinguishes missing from zero and accepts signed reported profit', () => {
    expect(ImpactImportSchema.parse(batch).values[0].value).toBe('0');
    const missing = { ...batch, values: [{ ...record, value: null }] };
    expect(ImpactImportSchema.parse(missing).values[0].value).toBeNull();
    expect(impactImportDigest(missing)).not.toBe(impactImportDigest(batch));
    expect(ImpactImportSchema.safeParse({ ...batch, values: [{ ...record, value: '-12.35' }] }).success).toBe(true);
  });
  it('rejects personal columns, unreviewed payloads and numeric rather than decimal text', () => {
    expect(ImpactImportSchema.safeParse({ ...batch, privacyReviewed: false }).success).toBe(false);
    expect(ImpactImportSchema.safeParse({ ...batch, values: [{ ...record, nationalId: 'test' }] }).success).toBe(false);
    expect(ImpactImportSchema.safeParse({ ...batch, values: [{ ...record, value: 0 }] }).success).toBe(false);
  });
  it('rejects overlapping dates even across versions, impossible dates and duplicates', () => {
    expect(
      ImpactImportSchema.safeParse({ ...batch, values: [record, { ...record, indicatorVersion: 2 }] }).success,
    ).toBe(false);
    expect(ImpactImportSchema.safeParse({ ...batch, values: [{ ...record, periodEnd: '2026-02-30' }] }).success).toBe(
      false,
    );
    expect(
      ImpactImportSchema.safeParse({ ...batch, locations: [location, { ...location, label: 'EXAMPLE TOWN' }] }).success,
    ).toBe(false);
  });
  it('rejects private or overly precise coordinate payloads', () => {
    expect(ImpactImportSchema.safeParse({ ...batch, locations: [{ ...location, latitude: 0.12345 }] }).success).toBe(
      false,
    );
    expect(ImpactImportSchema.safeParse({ ...batch, locations: [{ ...location, kind: 'residence' }] }).success).toBe(
      false,
    );
    expect(
      ImpactImportSchema.safeParse({ ...batch, locations: [{ ...location, publicSourceUrl: 'javascript:alert(1)' }] })
        .success,
    ).toBe(false);
    expect(
      ImpactImportSchema.safeParse({
        ...batch,
        locations: [{ ...location, publicSourceUrl: 'https://user:secret@example.org' }],
      }).success,
    ).toBe(false);
  });
  it('makes replay order independent and canonicalizes decimal zeros', () => {
    const feb = { ...record, periodStart: '2026-02-01', periodEnd: '2026-02-28', value: '2.50' };
    expect(impactImportDigest({ ...batch, values: [record, feb] })).toBe(
      impactImportDigest({
        ...batch,
        values: [
          { ...feb, value: '2.500' },
          { ...record, value: '0.000' },
        ],
      }),
    );
    expect(impactImportDigest({ ...batch, sourceVersion: 'two' })).not.toBe(impactImportDigest(batch));
  });
  it('requires explicit definition, unit, ownership, cadence and aggregation', () => {
    const definition = {
      code: 'people',
      version: 1,
      name: 'Records',
      definition: 'Unique records in the stated period',
      unit: 'records',
      cadence: 'monthly',
      aggregation: 'non_additive',
      target: null,
      ownerLabel: 'Project officer',
    };
    expect(ImpactIndicatorSchema.safeParse(definition).success).toBe(true);
    expect(ImpactIndicatorSchema.safeParse({ ...definition, definition: '' }).success).toBe(false);
  });
  it('denies non-officers and unavailable live memberships before flag evaluation', async () => {
    expect(impactEligibleRole('member')).toBe(false);
    const db = { query: jest.fn(async () => ({ rows: [] })) } as unknown as PoolClient;
    expect(await projectImpactEnabled(db, { groupId: 'g', userId: 'u', role: 'member' })).toBe(false);
    expect(await projectImpactEnabled(db, { groupId: 'g', userId: 'u', role: 'chairperson' })).toBe(false);
    expect(
      await projectImpactEnabled(db, { groupId: 'g', userId: 'u', role: 'chairperson', enterpriseReadOnly: true }),
    ).toBe(false);
  });
});

describe('Aggregate CSV adapter', () => {
  it('preserves explicit zeros and blanks and rejects an unexpected private column', () => {
    const rows = impactRowsFromCsv([
      [...IMPACT_CSV_HEADER],
      ['sales', '1', '2026-01-01', '2026-01-31', '0', 'Summary row'],
      ['sales', '1', '2026-02-01', '2026-02-28', '', 'Blank row'],
    ]);
    expect(rows.map((r) => r.value)).toEqual(['0', null]);
    expect(() =>
      impactRowsFromCsv([
        [...IMPACT_CSV_HEADER, 'phone'],
        ['sales', '1', '2026-01-01', '2026-01-31', '0', 'Summary row', 'private'],
      ]),
    ).toThrow(/exactly/);
  });
});
