import { sandboxChecks, readiness } from '@/lib/welfare/preflight';
import { translator, translations } from '@/lib/welfare/language';
import { pilotChecks } from '@/lib/welfare/setup';
import type { PoolClient } from 'pg';

const group = '11000000-2222-4333-8444-555555555555';
const env = {
  MPESA_ENV: 'sandbox',
  WELFARE_PILOT_GROUP_ID: group,
  WELFARE_COLLECTION_GROUPS: group,
  MPESA_CALLBACK_BASE_URL: 'https://staging.example.org',
  MPESA_CONSUMER_KEY: 'test',
  MPESA_CONSUMER_SECRET: 'test',
  MPESA_SHORTCODE: '123',
  MPESA_PASSKEY: 'test',
  MPESA_CALLBACK_TOKEN: 'test-only',
  DATABASE_URL: 'postgres://localhost/test',
  REDIS_URL: 'redis://localhost',
};
it('requires an explicitly configured sandbox group', () => {
  expect(Object.values(sandboxChecks(env)).every(Boolean)).toBe(true);
  for (const change of [
    { MPESA_ENV: 'production' },
    { WELFARE_COLLECTION_GROUPS: group + '0' },
    { MPESA_CALLBACK_BASE_URL: 'http://localhost' },
    { MPESA_CONSUMER_SECRET: '' },
    { MPESA_CALLBACK_TOKEN: '   ' },
    { WELFARE_PILOT_GROUP_ID: '' },
  ]) {
    expect(Object.values(sandboxChecks({ ...env, ...change })).every(Boolean)).toBe(false);
  }
});
it('includes group-specific reconciliation issues in readiness', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce({
      rows: [{ ledger: false, workspace: true, notices: true, quiet: true, reviewers: true, covered: true }],
    })
    .mockResolvedValueOnce({ rows: [{ stale: 0, unmatched: 1 }] });
  const result = await readiness({ query } as unknown as PoolClient, group);
  expect(result['Ledger accounts']).toBe(false);
  expect(result['No stale or unmatched payments']).toBe(false);
  for (const [sql, args] of query.mock.calls) {
    expect(args).toEqual([group]);
    expect(sql).toMatch(/^\s*SELECT/i);
  }
});
it('distinguishes real payments, tests and paused collections', () => {
  const sw = translator(true);
  expect(['sandbox', 'production', 'paused'].map(sw)).toEqual(['majaribio', 'malipo halisi', 'imesitishwa']);
  expect(sw('My membership card')).toBe('Kadi yangu ya uanachama');
  expect(sw('approved')).not.toBe(sw('disbursed'));
  expect(sw('constructor')).toBe('constructor');
  for (const [key, value] of Object.entries(translations)) {
    expect(translator(false)(key)).toBe(key);
    expect(value.trim()).not.toBe('');
  }
});
it('keeps the same pilot rules in Kiswahili', () => {
  const counts = { members: 3, reviewers: 2, approvals: 2, confirmed: true, schemes: 1 };
  expect(pilotChecks(counts, true).map((c) => c.done)).toEqual(pilotChecks(counts).map((c) => c.done));
  expect(pilotChecks(counts, true)[1].label).toContain('Wasimamizi');
});
