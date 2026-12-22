import { parseGreenhouseJobs, parseOpportunityFeed, syncOpportunityFeed } from '@/lib/services/opportunity-feed';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));

test('reads an RSS notice with an explicit closing date rather than its publication date', () => {
  const entries = parseOpportunityFeed(
    '<rss><channel><item><title>Field &amp; office officer</title><link>https://example.org/jobs/1</link>' +
      '<pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>' +
      '<closingDate>2027-01-20T17:00:00+03:00</closingDate></item></channel></rss>',
  );
  expect(entries).toEqual([
    {
      title: 'Field & office officer',
      url: 'https://example.org/jobs/1',
      closesAt: '2027-01-20T17:00:00+03:00',
    },
  ]);
});

test('chooses the Atom alternate link and leaves an unknown deadline empty', () => {
  expect(
    parseOpportunityFeed(
      '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Community officer</title>' +
        '<link rel="self" href="https://example.org/feed/1"/>' +
        '<link href="https://example.org/jobs/1"/></entry></feed>',
    ),
  ).toEqual([{ title: 'Community officer', url: 'https://example.org/jobs/1', closesAt: '' }]);
});

test('rejects document types and malformed feeds', () => {
  expect(() => parseOpportunityFeed('<!DOCTYPE rss><rss/>')).toThrow('document type');
  expect(() => parseOpportunityFeed('<rss><channel></rss>')).toThrow();
});

test('does not use the database when the feed pilot is disabled', async () => {
  const enabled = process.env.OPPORTUNITY_FEED_ENABLED;
  delete process.env.OPPORTUNITY_FEED_ENABLED;
  try {
    await expect(syncOpportunityFeed()).resolves.toEqual({ staged: 0, revised: 0, skipped: 0 });
  } finally {
    if (enabled !== undefined) process.env.OPPORTUNITY_FEED_ENABLED = enabled;
  }
});

test('takes only Kenya jobs from an employer Greenhouse board without inferring a deadline', () => {
  expect(
    parseGreenhouseJobs(
      JSON.stringify({
        jobs: [
          {
            title: 'Treasury Associate',
            absolute_url: 'https://job-boards.greenhouse.io/example/jobs/1',
            location: { name: 'Kenya, Uganda' },
          },
          {
            title: 'Office Assistant',
            absolute_url: 'https://job-boards.greenhouse.io/example/jobs/2',
            location: { name: 'Singapore' },
          },
        ],
      }),
    ),
  ).toEqual([{ title: 'Treasury Associate', url: 'https://job-boards.greenhouse.io/example/jobs/1', closesAt: '' }]);
  expect(() => parseGreenhouseJobs('{}')).toThrow('Greenhouse jobs');
});
