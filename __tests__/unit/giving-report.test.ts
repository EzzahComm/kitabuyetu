import { givingSections, exportData } from '@/lib/utils/giving-export';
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

describe('mixed giving across Rotary years', () => {
  const member = { membership_id: 'm', guest_id: null, guest_name: null };
  const names = new Map([['m', 'Sam']]);
  const project = { ...member, category: 'Project fundraising' };
  const rows: Gift[] = [
    { ...pledge, amount: '100', ...member },
    { ...gift, amount: '25', ...member },
    { ...gift, id: 'second', amount: '35', date: '2026-08-12', method: 'cash', ...member },
    { ...pledge, id: 'unpaid', category: 'Fellowship', date: '2026-07-01', amount: '80' },
    { ...pledge, id: 'fund', date: '2026-12-31', amount: '200', ...project },
    { ...gift, id: 'settled', pledge_id: 'fund', date: '2027-01-01', amount: '200', ...project },
    { ...gift, id: 'direct', pledge_id: null, date: '2027-06-30', amount: '40', ...member },
    { ...gift, id: 'guest-direct', pledge_id: null, date: '2027-07-01', amount: '15' },
    { ...pledge, id: 'cancelled', state: 'withdrawn' },
    { ...gift, id: 'pending', category: 'Fellowship', pledge_id: 'unpaid', state: 'pending', amount: '80' },
  ];
  rows.reverse();
  const report = givingReport(rows, names);
  test('exports only open balances in the pledge subtotal and all receipts in the other tables', () => {
    const data = exportData('Test club', ['', '', '', ''], givingSections(report));
    expect(data.tables.map((t) => t.total)).toEqual([
      ['Total', 315, 380, 260, 120],
      ['Total', 180, 60, 120],
      ['Total', 315, 380, 260, 120],
      ['Total', 315, 380, 260, 120],
    ]);
  });
  test('exports selected periods and type with numeric amounts', () => {
    const filters = ['Happy Dollar', 'Member', '2025–2026', '2026-06'];
    const data = exportData('Test club', filters, givingSections(givingReport(rows, names, ...filters)));
    for (const value of filters) expect(data.filters.join(' ')).toContain(value);
    expect(data.tables[0].rows).toEqual([['Sam · Member', 0, 100, 60, 40]]);
    expect(data.tables[1].total).toEqual(['Total', 100, 60, 40]);
  });
  test('reconciles direct gifts, instalments, open and fully settled pledges', () => {
    expect(report.total).toEqual({ received: 31500, pledged: 38000, applied: 26000, outstanding: 12000 });
    expect(report.open.map((o) => [o.id, o.totals.outstanding])).toEqual([
      ['unpaid', 8000],
      ['abc', 4000],
    ]);
    expect(report.months.size).toBe(7);
    expect(report.years.size).toBe(3);
    expect(report.people.size).toBe(2);
  });
  test.each([
    ['2025–2026', 0, 100, 60, 40],
    ['2026–2027', 300, 280, 200, 80],
    ['2027–2028', 15, 0, 0, 0],
    ['2026-06', 0, 100, 60, 40],
    ['2026-07', 25, 80, 0, 80],
    ['2026-08', 35, 0, 0, 0],
    ['2026-12', 0, 200, 200, 0],
    ['2027-01', 200, 0, 0, 0],
    ['2027-06', 40, 0, 0, 0],
    ['2027-07', 15, 0, 0, 0],
  ] as const)('matches the summary and selected period for %s', (period, r, p, a, o) => {
    const annual = period.includes('–');
    const expected = { received: r * 100, pledged: p * 100, applied: a * 100, outstanding: o * 100 };
    expect((annual ? report.years : report.months).get(period)).toEqual(expected);
    expect(givingReport(rows, names, '', '', annual ? period : '', annual ? '' : period).total).toEqual(expected);
  });
  test.each([
    ['Happy Dollar', '', '', '', 115, 40],
    ['Happy Dollar', 'Member', '2025–2026', '2026-06', 0, 40],
    ['Happy Dollar', 'Member', '2026–2027', '2026-07', 25, 0],
    ['Happy Dollar', 'Non-member', '2027–2028', '2027-07', 15, 0],
    ['Fellowship', 'Non-member', '2026–2027', '2026-07', 0, 80],
    ['Project fundraising', 'Member', '2026–2027', '', 200, 0],
  ] as const)('filters %s %s %s %s', (category, type, year, month, received, outstanding) => {
    const result = givingReport(rows, names, category, type, year, month);
    expect(result.total.received).toBe(received * 100);
    expect(result.total.outstanding).toBe(outstanding * 100);
    expect(result.open).toHaveLength(outstanding ? 1 : 0);
  });
  test('returns no rows for an unmatched combination', () => {
    const result = givingReport(rows, names, 'Fellowship', 'Member');
    expect([result.people.size, result.months.size, result.years.size, result.open.length]).toEqual([0, 0, 0, 0]);
  });
});
