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
