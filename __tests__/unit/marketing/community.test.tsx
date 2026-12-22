import { renderToStaticMarkup } from 'react-dom/server';
import { EventSchema, ProductSchema, eventGroups, registrationOpen } from '@/lib/cms/community';
import { getStoreProducts, getCommunityEvents } from '@/lib/cms/sanity';
import EventPage from '@/app/events/[slug]/page';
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
  for (const label of ['Small', ' small ', '  ']) {
    expect(ProductSchema.safeParse({ ...shirt, variants: [item, { ...item, label }] }).success).toBe(false);
  }
});
it('prefills one WhatsApp enquiry for the available option only', async () => {
  jest.mocked(getStoreProducts).mockResolvedValue([shirt]);
  const html = renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ slug: 'shirt' }) }));
  expect(getStoreProducts).toHaveBeenCalledWith('shirt');
  const links = Array.from(html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g));
  expect(links).toHaveLength(1);
  const message = new URL(links[0][1]).searchParams.get('text');
  expect(message).toContain('Shirt (Small)');
  expect(message).toContain('KES 500');
  expect(message).not.toContain('Large');
  expect(html).toContain('Sold out');
});

it('displays the same Nairobi registration deadline on the card and detail, then removes the action', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const deadline = '2026-09-01T11:00:00.000Z';
    jest.mocked(getCommunityEvents).mockResolvedValue([{ ...event, registrationClosesAt: deadline }]);
    const renderDetail = async () =>
      renderToStaticMarkup(await EventPage({ params: Promise.resolve({ slug: 'training' }) }));
    const detail = await renderDetail();
    expect(getCommunityEvents).toHaveBeenCalledWith({ slug: 'training' });
    const cards = renderToStaticMarkup(await EventsSection({ home: true }));
    for (const html of [detail, cards]) {
      expect(html).toContain('Registration closes');
      expect(html).toContain(deadline);
      expect(html).toMatch(/(14:00|2:00\s*pm) EAT/i);
    }
    expect(detail).toContain('Register now');
    clock.mockReturnValue(Date.parse(deadline));
    const closed = await renderDetail();
    expect(closed).toContain('Registration closed');
    expect(closed).not.toContain(event.registrationUrl);
    jest.mocked(getCommunityEvents).mockResolvedValue([{ ...event, status: 'Postponed' }]);
    const changed = await renderDetail();
    expect(changed).toContain('Postponed');
    expect(changed).not.toContain('Registration closes');
    expect(changed).not.toContain('Register now');
  } finally {
    clock.mockRestore();
  }
});

it('offers hosted ticket checkout only while sales are open', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const paid = { ...event, ticketPriceKes: 800, registrationClosesAt: '2026-09-01T11:00:00Z' };
    for (const [data, label] of [
      [paid, 'Buy tickets'],
      [{ ...paid, soldOut: true }, 'Sold out'],
      [{ ...paid, registrationUrl: null }, 'Ticket sales coming soon'],
      [{ ...paid, registrationClosesAt: new Date(now).toISOString() }, 'Registration closed'],
    ] as const) {
      jest.mocked(getCommunityEvents).mockResolvedValue([data]);
      const html = renderToStaticMarkup(await EventPage({ params: Promise.resolve({ slug: event.slug }) }));
      expect(html).toContain(label);
      expect(html.includes(event.registrationUrl!)).toBe(label === 'Buy tickets');
      expect(html).toContain('Ask about this event');
    }
  } finally {
    clock.mockRestore();
  }
});
it('exposes checkout only for available variants with safe links', async () => {
  const checkoutUrl = 'https://example.org/checkout/small';
  const product = ProductSchema.parse({
    ...shirt,
    variants: [
      { ...item, checkoutUrl },
      { ...item, label: 'Medium', checkoutUrl: 'javascript:alert(1)' },
      { ...item, label: 'Large', inStock: false, checkoutUrl: 'https://example.org/checkout/large' },
    ],
  });
  jest.mocked(getStoreProducts).mockResolvedValue([product]);
  const html = renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ slug: shirt.slug }) }));
  expect(html).toContain(checkoutUrl);
  expect(html).not.toContain('/checkout/large');
  expect(html).not.toContain('javascript:');
});
