import { renderToStaticMarkup } from 'react-dom/server';
import { OpportunityCards } from '@/components/marketing/sections/opportunities';
import { NAV_ITEMS, ROUTES } from '@/components/marketing/routes';

it('shows partner attribution and keeps the existing detail view and application path', () => {
  const html = renderToStaticMarkup(
    <OpportunityCards
      offers={[{ id: 'opaque-id', title: 'Training', opportunity_type: 'training', partner_name: 'Example partner' }]}
    />,
  );
  expect(html).toContain('Example partner');
  expect(html).toContain('href="/ecosystem/marketplace/opaque-id"');
  expect(NAV_ITEMS).toContainEqual({ label: 'Opportunities', href: ROUTES.ecosystemMarketplace });
});

it('distinguishes empty content from a failed feed without publishing examples', () => {
  const empty = renderToStaticMarkup(<OpportunityCards offers={[]} />);
  const unavailable = renderToStaticMarkup(<OpportunityCards offers={null} />);
  expect(empty).toContain('Check the Marketplace');
  expect(unavailable).toContain('couldn’t load');
  for (const html of [empty, unavailable]) {
    expect(html).toContain('href="/ecosystem/marketplace"');
    expect(html).not.toContain('<li>');
  }
});

it('marks undated featured notices without inviting applications', () => {
  const html = renderToStaticMarkup(
    <OpportunityCards
      offers={[
        {
          id: 'notice',
          title: 'Funding watch',
          opportunity_type: 'grant',
          partner_name: 'Issuer',
          schedule: { noticeStatus: 'unverified' },
        },
      ]}
    />,
  );
  expect(html).toContain('Application status unverified');
  expect(html).not.toContain('Applications open');
});
