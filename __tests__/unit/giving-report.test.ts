import { givingReport } from '@/lib/utils/giving-report';
import type { Gift } from '@/lib/utils/dues';
const pledge: Gift = {
  id: 'abc',
  membership_id: null,
  guest_id: 'guest',
  guest_name: 'Alex',
  category: 'Happy Dollar',
  note: '',
  method: 'pledge',
  pledge_id: null,
  amount: '10.50',
  date: '2026-06-30',
  receipt: null,
  state: 'pledged',
};
const gift: Gift = {
  ...pledge,
  id: 'def',
  pledge_id: 'abc',
  state: 'received',
  amount: '4.20',
  date: '2026-07-01',
  method: 'mpesa',
};
test('attributes later payments to the original pledge and income to the receipt month', () => {
  const rows = [
    pledge,
    gift,
    ...(['failed', 'pending', 'review', 'withdrawn'] as const).map((state) => ({ ...gift, state })),
  ];
  const r = givingReport(rows, new Map());
  expect(r.years.get('2025–2026')).toEqual({ pledged: 1050, applied: 420, outstanding: 630, received: 0 });
  expect(r.months.get('2026-07')?.received).toBe(420);
  expect(
    givingReport(rows, new Map(), 'Happy Dollar', 'Non-member', '2025–2026', '2026-06').open[0].totals.outstanding,
  ).toBe(630);
});
test('separates same-name contributors and direct gifts from pledge payments', () => {
  const rows = [
    pledge,
    { ...gift, amount: '10.50' },
    { ...gift, pledge_id: null, guest_id: 'other' },
    { ...gift, guest_id: null, guest_name: null, membership_id: 'm', pledge_id: null, category: 'Other' },
  ];
  const r = givingReport(rows, new Map([['m', 'Alex']]));
  expect(r.people.size).toBe(3);
  expect(r.open).toHaveLength(0);
  expect(r.total.received).toBe(1890);
  expect(givingReport(rows, new Map(), 'Happy Dollar', 'Member').total.received).toBe(0);
});
