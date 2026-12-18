import { renderToStaticMarkup } from 'react-dom/server';
import { Website } from '@/components/enterprise/website';
import { siteSchema, type Site } from '@/lib/enterprise-site';

const event: Site['events'][number] = {
  kind: 'Webinar',
  title: 'Water day',
  venue: '',
  action: 'Get tickets',
  start: '2026-01-01T10:00:00Z',
  end: '2026-01-01T11:00:00Z',
  url: 'https://example.org/buy',
  replay: 'https://example.org/watch',
};
const site: Site = { headline: 'Welcome', intro: '', campaign: 'water', events: [event], layout: 'cards' };
function view(time: string) {
  return renderToStaticMarkup(
    <Website site={site} color="#fedcba" origin="https://example.com" now={Date.parse(time)} />,
  );
}
it('switches tickets to recaps at the exact end and uses canonical donations', () => {
  const live = view(event.start);
  expect(live).toContain('In progress');
  expect(live).toContain('https://example.com/fundraise/water');
  expect(live).toContain(event.url);
  expect(live).not.toContain(event.replay);
  const past = view(event.end);
  expect(past).toContain('Past events');
  expect(past).not.toContain(event.url);
  expect(past).toContain(event.replay);
});
it.each(['javascript:alert(1)', '//example.org', 'http://example.org', 'https://user@example.org'])(
  'rejects unsafe links %s',
  (url) => {
    expect(siteSchema.safeParse({ ...site, events: [{ ...event, url }] }).success).toBe(false);
  },
);
it('rejects zero-length events and campaign paths', () => {
  expect(siteSchema.safeParse({ ...site, events: [{ ...event, end: event.start }] }).success).toBe(false);
  expect(siteSchema.safeParse({ ...site, campaign: '../login' }).success).toBe(false);
});

const product = { name: 'Shirt', description: 'Large', photo: '', available: true, price: '1200.50' };
it('uses only the configured client number and suppresses enquiries for unavailable products', () => {
  const store = { ...site, products: [product, { ...product, name: 'Hat', available: false }] };
  const render = (whatsapp?: string) =>
    renderToStaticMarkup(<Website site={{ ...store, whatsapp }} color={null} origin="https://example.com" now={0} />);
  expect(render()).not.toContain('wa.me/');
  const html = render('+254712345678');
  expect(html).toContain('https://wa.me/254712345678');
  expect(html).toContain('Unavailable');
  expect(html.match(/wa.me\//g)).toHaveLength(1);
  expect(html).toContain('KES 1,200.50');
});
it.each(['-10', '1e5', '1.002', '9999999999', 'NaN', ''])('rejects invalid prices %s', (price) => {
  expect(siteSchema.safeParse({ ...site, products: [{ ...product, price }] }).success).toBe(false);
});
it('rejects foreign billing fields, invalid phones and unsafe photos', () => {
  for (const extra of [
    { monthlyFee: 0 },
    { whatsapp: 'not a number' },
    { products: [{ ...product, photo: 'javascript:alert(1)' }] },
  ]) {
    expect(siteSchema.safeParse({ ...site, ...extra }).success).toBe(false);
  }
});
