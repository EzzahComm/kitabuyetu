import type { givingReport, Totals } from './giving-report';

export type GivingSection = {
  title: string;
  total: Totals;
  rows: [string, string, Totals][];
  balances?: boolean;
};
export function givingSections(report: ReturnType<typeof givingReport>): GivingSection[] {
  const periods = (map: Map<string, Totals>) =>
    [...map.keys()]
      .sort()
      .reverse()
      .map((k): [string, string, Totals] => [k, k, map.get(k)!]);
  const openTotal = report.open.reduce(
    (acc, { totals }) => ({
      received: 0,
      pledged: acc.pledged + totals.pledged,
      applied: acc.applied + totals.applied,
      outstanding: acc.outstanding + totals.outstanding,
    }),
    { received: 0, pledged: 0, applied: 0, outstanding: 0 },
  );
  return [
    { total: report.total, title: 'Contributor', rows: [...report.people].map(([id, t]) => [id, t.label, t]) },
    {
      total: openTotal,
      title: 'Outstanding pledges',
      balances: true,
      rows: report.open.map((o) => [o.id, o.label, o.totals]),
    },
    { total: report.total, title: 'Month', rows: periods(report.months) },
    { total: report.total, title: 'Rotary year', rows: periods(report.years) },
  ];
}
export function exportData(group: string, filters: string[], sections: GivingSection[]) {
  const [category, type, year, month] = filters.map((v) => v || 'All');
  return {
    group,
    title: 'Giving & pledge report',
    filters: [
      'Category · ' + category + '     Contributor type · ' + type,
      'Rotary year · ' + year + '     Month · ' + month + '     Currency · KES',
    ],
    note: 'Receipts use the payment date. Applied amounts include later payments against pledges made in the selected period. Outstanding pledges are voluntary.',
    tables: sections.map(({ title, rows, balances, total }) => {
      const values = (t: Totals) =>
        [t.received, t.pledged, t.applied, t.outstanding].slice(balances ? 1 : 0).map((v) => v / 100);
      const amounts = balances
        ? ['Pledged', 'Applied', 'Outstanding']
        : ['Received', 'Pledged', 'Applied', 'Outstanding'];
      return {
        title,
        headers: [title, ...amounts],
        rows: rows.map(([, label, t]) => [label, ...values(t)]),
        total: ['Total', ...values(total)],
        empty: balances ? 'No outstanding pledges in this selection.' : 'No matching activity.',
      };
    }),
  };
}
export type GivingExport = ReturnType<typeof exportData>;
