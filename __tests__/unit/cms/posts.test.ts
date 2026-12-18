const mockFetch = jest.fn();
jest.mock('@sanity/client', () => ({ createClient: () => ({ fetch: mockFetch }) }));
jest.mock('@sanity/image-url', () => ({ createImageUrlBuilder: () => null }));

const previous = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
process.env.NEXT_PUBLIC_SANITY_PROJECT_ID = 'test';
const cms: typeof import('@/lib/cms/sanity') = jest.requireActual('@/lib/cms/sanity');
if (previous === undefined) delete process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
else process.env.NEXT_PUBLIC_SANITY_PROJECT_ID = previous;

test('limits homepage results at the source and keeps rich text on detail pages', async () => {
  await cms.getPosts('latest');
  await cms.getPosts();
  await cms.getPostSlugs();
  await cms.getPostBySlug('example');
  const [latest, list, paths, detail] = mockFetch.mock.calls.map(([query]) => query);
  expect(latest).toContain('[0...3]');
  expect(list).not.toContain('[0...3]');
  for (const query of [latest, list, paths]) {
    expect(query).not.toMatch(/content|faq|howToSteps/);
  }
  expect(paths).not.toContain('excerpt');
  expect(detail).toContain('content');
});

test('returns empty lists on a CMS outage', async () => {
  mockFetch.mockRejectedValue(new Error('offline'));
  expect(await cms.getPosts()).toEqual([]);
  expect(await cms.getPostSlugs()).toEqual([]);
});
