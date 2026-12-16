import { checkHubBatch } from '@/lib/hub/dry-run';
import { HUB_LIMITS } from '@/lib/hub/policy';

const now = Date.parse('2026-12-17T10:00:00Z');
const job = {
  source: 'reliefweb',
  external_id: '123',
  kind: 'job',
  title: 'Fixture',
  summary: 'For review',
  publisher_name: 'Example',
  original_url: 'https://reliefweb.int/job/123',
  application_url: 'https://example.org/apply',
  deadline_at: '2026-12-18T13:00:00+03:00',
};

it('deduplicates accepted records by source ID and canonical URL without collapsing distinct portal routes', () => {
  const other = { ...job, source: 'eu-funding', original_url: 'https://ec.europa.eu/portal#/1' };
  const report = checkHubBatch(
    [
      { ...job, title: '' },
      job,
      { ...job, external_id: ' 123 ', original_url: 'https://reliefweb.int/other' },
      { ...job, external_id: '456', original_url: 'https://RELIEFWEB.int:443/job/123' },
      other,
      { ...other, external_id: '124', original_url: 'https://ec.europa.eu/portal#/2' },
    ],
    now,
  );
  expect(report.eligibleForReview).toBe(3);
  expect(report.results.map((result) => result.issue)).toEqual([
    'invalid fields',
    null,
    'duplicate source ID',
    'duplicate canonical URL',
    null,
    null,
  ]);
});

it.each([
  { original_url: 'https://reliefweb.int.example.org/job' },
  { application_url: 'http://example.org/apply' },
  { application_url: null },
  { deadline_at: '2026-12-17T13:00:00+03:00' },
  { deadline_at: null },
  { rolling: true },
  { kind: 'event', event_starts_at: '2026-12-19T09:00:00Z' },
  { kind: 'webinar', event_starts_at: '2026-12-16T10:00:00Z', event_ends_at: '2026-12-17T10:00:00Z' },
  { state: 'published' },
])('flags invalid or expired records for review %j', (fields) => {
  expect(checkHubBatch([{ ...job, ...fields }], now).eligibleForReview).toBe(0);
});

it('accepts rolling opportunities and research without a deadline, and bounds the batch', () => {
  expect(checkHubBatch([{ ...job, rolling: true, deadline_at: null }], now).eligibleForReview).toBe(1);
  expect(
    checkHubBatch([{ ...job, kind: 'research', application_url: null, deadline_at: null }], now).eligibleForReview,
  ).toBe(1);
  expect(() => checkHubBatch(Array(HUB_LIMITS.maxCandidatesPerRun + 1).fill(job))).toThrow(/at most/);
});
