import { renderToStaticMarkup } from 'react-dom/server';
import { EventSchema, ProductSchema, eventGroups, registrationOpen } from '@/lib/cms/community';
import { getStoreProducts, getCommunityEvents } from '@/lib/cms/sanity';
import ProductPage from '@/app/store/[slug]/page';
import { EventsSection } from '@/components/marketing/community-events';
jest.mock('@/lib/cms/sanity', () => ({
  getStoreProducts: jest.fn(),
  getCommunityEvents: jest.fn(),
  urlForImage: () => '/img/test.png',
}));
jest.mock('@/components/marketing/page-shell', () => ({
  PageShell: ({ children }: { children: React.ReactNode }) => children,
}));
const now = Date.parse('2026-09-01T10:00:00Z');
const event = EventSchema.parse({
  slug: 'training',
  title: 'Training',
  summary: 'Example',
  kind: 'Workshop',
  venue: 'Online',
  organiser: 'Club',
  startsAt: '2026-09-01T13:00:00+03:00',
  endsAt: '2026-09-01T15:00:00+03:00',
  visibleFrom: '2026-08-01T00:00:00Z',
  status: 'Scheduled',
  registrationUrl: 'https://example.org/register',
});
const item = { label: 'Small', inStock: true, priceKes: 500 };
const shirt = ProductSchema.parse({
  slug: 'shirt',
  title: 'Shirt',
  category: 'Apparel',
  description: 'Cotton',
  delivery: 'Collection',
  photo: { asset: { _ref: 'image-abc-100x100-png' } },
  variants: [item, { ...item, label: 'Large', inStock: false }],
});
it('honours local start and end, cancelled events, scheduled publishing and deadlines', () => {
  expect(registrationOpen(event, now - 1)).toBe(true);
  expect(registrationOpen(event, now)).toBe(false);
  expect(registrationOpen({ ...event, status: 'Cancelled' }, now - 1)).toBe(false);
  expect(registrationOpen({ ...event, registrationClosesAt: '2026-08-31T15:00:00Z' }, now - 1)).toBe(false);
  expect(eventGroups([event], now).featured).toBe(event);
  expect(eventGroups([event], Date.parse(event.endsAt)).past).toEqual([event]);
  expect(eventGroups([{ ...event, visibleFrom: event.endsAt }], now).current).toEqual([]);
  expect(EventSchema.safeParse({ ...event, endsAt: event.startsAt }).success).toBe(false);
});
it('shows current events alongside the replay archive', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    jest.mocked(getCommunityEvents).mockResolvedValue([
      event,
      {
        ...event,
        slug: 'past',
        title: 'Earlier',
        startsAt: '2026-08-30T10:00:00Z',
        endsAt: '2026-08-30T11:00:00Z',
        replayUrl: 'https://example.org/video',
      },
    ]);
    const html = renderToStaticMarkup(await EventsSection({ home: true }));
    expect(html).toContain('Replay available');
    expect(html).toContain('/events/training');
    expect(html).toContain('/events/past');
  } finally {
    clock.mockRestore();
  }
});
it('rejects ambiguous variants', () => {
  expect(ProductSchema.safeParse({ ...shirt, variants: [item, item] }).success).toBe(false);
});
it('prefills one WhatsApp enquiry for the available option only', async () => {
  jest.mocked(getStoreProducts).mockResolvedValue([shirt]);
  const html = renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ slug: 'shirt' }) }));
  const links = Array.from(html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g));
  expect(links).toHaveLength(1);
  const message = new URL(links[0][1]).searchParams.get('text');
  expect(message).toContain('Shirt (Small)');
  expect(message).toContain('KES 500');
  expect(message).not.toContain('Large');
  expect(html).toContain('Sold out');
});
