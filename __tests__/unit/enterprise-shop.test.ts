import { quote, adjust, requestSchema } from '@/lib/enterprise-shop';
import { siteSchema } from '@/lib/enterprise-site';
const id = '93ccd976-0371-4332-8e50-523ee6de466f';
const product = {
  inventory: { id, stock: 4 },
  name: 'School shirt',
  price: '850',
  photo: '',
  description: '',
  available: true,
};
const site = {
  headline: 'Workshop',
  intro: '',
  products: [product],
  layout: 'cards' as const,
  events: [],
  campaign: '',
};
const line = { id, quantity: 3, price: '850' };
const order = quote(site, [line]);
test('orders use the published name and exact price, refusing stale, unavailable and oversold items', () => {
  expect(order[0].name).toBe(product.name);
  expect(() => quote(site, [{ ...line, price: '10' }])).toThrow();
  expect(() => quote({ ...site, products: [{ ...product, available: false }] }, [line])).toThrow();
  expect(() => quote(site, [{ ...line, quantity: 5 }])).toThrow();
});
test('confirmation spends stock once and cancellation can restore it', () => {
  const next = adjust(site, order, false);
  expect(next.products?.[0].inventory?.stock).toBe(1);
  expect(() => adjust(next, order, false)).toThrow();
  expect(adjust(next, order, true)).toEqual(site);
  expect(product.inventory.stock).toBe(4);
});
test('legacy items still load and duplicate or invalid stock is rejected', () => {
  expect(siteSchema.safeParse({ ...site, products: [{ ...product, inventory: undefined }] }).success).toBe(true);
  expect(siteSchema.safeParse({ ...site, products: [product, product] }).success).toBe(false);
  const request = { requestId: id, contact: '+254700000000', notes: '', channel: 'direct', items: [line] };
  expect(requestSchema.safeParse(request).success).toBe(true);
  expect(requestSchema.safeParse({ ...request, items: [line, line] }).success).toBe(false);
  expect(requestSchema.safeParse({ ...request, items: [{ ...line, quantity: -1 }] }).success).toBe(false);
});
