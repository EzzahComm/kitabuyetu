import { renderToStaticMarkup } from 'react-dom/server';
import Hub from '@/app/opportunities/page';
import Jobs from '@/app/jobs/page';
jest.mock('@/components/marketing/page-shell', () => ({
  PageShell: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/lib/services/ecosystem.service', () => ({
  listOpportunityCards: async () =>
    ['upcoming', 'unverified'].map((noticeStatus) => ({
      id: noticeStatus,
      title: 'Training',
      partner_name: 'Issuer',
      opportunity_type: 'training',
      schedule: { noticeStatus },
    })),
}));
jest.mock('@/lib/services/campaigns.service', () => ({ campaignsService: { listActiveCampaigns: async () => [] } }));
jest.mock('@/lib/services/hr-vacancies', () => ({
  openVacancies: async () => [
    { title: 'Internal', slug: 'internal', department: 'marketing', employmentType: 'contract', location: 'Nairobi' },
  ],
}));
jest.mock('@/lib/services/opportunity-review', () => ({
  publicNotices: async (kind: string) => [
    {
      id: 'external',
      title: 'External offer',
      issuer: 'Foundation',
      location: 'Kisumu',
      closes_at: new Date('2029-02-01T00:00:00Z'),
      reviewed_at: new Date('2026-12-23T00:00:00Z'),
      kind,
    },
  ],
}));
jest.mock('@/lib/cms/sanity', () => ({
  getFundingWatch: async () => [{ title: 'Watch', slug: 'watch' }],
  getStoreProducts: async () => [{ title: 'Book', slug: 'book', variants: [{ priceKes: 500, inStock: false }] }],
  urlForImage: () => null,
  getCommunityEvents: async () => [
    {
      title: 'Workshop',
      slug: 'meeting',
      status: 'Scheduled',
      startsAt: '2099-02-01T10:00:00Z',
      endsAt: '2099-02-02T10:00:00Z',
      visibleFrom: '2020-02-01T00:00:00Z',
      ticketPriceKes: 900,
    },
  ],
}));
it('uses Marketplace notice labels, Funding watch and existing checkout states', async () => {
  const html = renderToStaticMarkup(await Hub({ searchParams: Promise.resolve({}) }));
  for (const text of [
    'Upcoming · Applications have not opened',
    'Application status unverified',
    'Source · Issuer',
    'Check the official source for application dates.',
    '/events/meeting',
    'Ticket sales coming soon',
    '/store/book',
    'Sold out',
    '/opportunities/grant/external',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('Applications open');
});
it('keeps notices out of the grants filter', async () => {
  const html = renderToStaticMarkup(await Hub({ searchParams: Promise.resolve({ type: 'Grants' }) }));
  expect(html).not.toContain('/resources/watch');
  expect(html).toContain('/opportunities/grant/external');
});
it('separates external vacancies from HR applications', async () => {
  const html = renderToStaticMarkup(await Jobs());
  for (const text of [
    '/careers/internal',
    '/opportunities/job/external',
    'Foundation',
    'Source checked',
    'EAT',
    'Employment type',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('/careers/external');
});
