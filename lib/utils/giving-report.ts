import type { Gift } from './dues';
import { rotaryYear } from '../groups/rotary';

export const yearLabel = (date: string) => {
  const y = rotaryYear(date);
  return y + '–' + (y + 1);
};
export const kind = (g: Gift) => (g.membership_id ? 'Member' : 'Non-member');
const cents = (g: Gift) => Math.round(Number(g.amount) * 100);
const empty = () => ({ received: 0, pledged: 0, applied: 0, outstanding: 0 });
export type Totals = ReturnType<typeof empty>;
export function givingReport(
  gifts: Gift[],
  names: Map<string, string>,
  category = '',
  type = '',
  year = '',
  month = '',
) {
  const paid = new Map<string, number>();
  // Include receipts outside the selected period when settling an earlier pledge.
  for (const g of gifts)
    if (g.state === 'received' && g.pledge_id) paid.set(g.pledge_id, (paid.get(g.pledge_id) ?? 0) + cents(g));
  const people = new Map<string, Totals & { label: string }>();
  const months = new Map<string, Totals>(),
    years = new Map<string, Totals>();
  const total = empty();
  const open: { id: string; label: string; totals: Totals }[] = [];
  function bucket(map: Map<string, Totals>, key: string) {
    const row = map.get(key) ?? empty();
    map.set(key, row);
    return row;
  }
  for (const g of gifts) {
    const y = yearLabel(g.date),
      m = g.date.slice(0, 7);
    if (
      (g.state !== 'received' && g.state !== 'pledged') ||
      (year && year !== y) ||
      (month && month !== m) ||
      (category && category !== g.category) ||
      (type && type !== kind(g))
    )
      continue;
    const key = kind(g) + ':' + (g.membership_id ?? g.guest_id ?? g.id);
    const label =
      (g.membership_id
        ? (names.get(g.membership_id) ?? 'Former member · ' + g.membership_id.slice(0, 6))
        : g.guest_name + ' · ' + g.guest_id?.slice(0, 6)) +
      ' · ' +
      kind(g);
    const person = people.get(key) ?? { label, ...empty() };
    people.set(key, person);
    const line = empty();
    if (g.state === 'received') line.received = cents(g);
    else {
      line.pledged = cents(g);
      line.applied = paid.get(g.id) ?? 0;
      line.outstanding = Math.max(0, line.pledged - line.applied);
      if (line.outstanding)
        open.push({
          id: g.id,
          label: g.date + ' · ' + label + ' · ' + g.category + ' · ' + g.id.slice(0, 6),
          totals: line,
        });
    }
    for (const row of [total, person, bucket(months, m), bucket(years, y)]) {
      row.received += line.received;
      row.pledged += line.pledged;
      row.applied += line.applied;
      row.outstanding += line.outstanding;
    }
  }
  return { people, months, years, total, open };
}
