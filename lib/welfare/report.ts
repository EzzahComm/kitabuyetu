import { cell } from './statement';
import { schedule, type Account } from './governance';
export type FundReport = {
  generated: string;
  collected: string;
  paid: string;
  balance: string;
  reserved: string;
  available: string;
  pending: number;
  months: { month: string; receipts: number; payouts: number }[];
  committee: { approvals: number; rejections: number; reviewers: number; reviewed: number; hours: number | null };
};
const cents = (n: number | string) => Math.round(Number(n) * 100);
export function forecast(report: FundReport, percent: number) {
  const recent = report.months.slice(-4, -1);
  const income = recent.reduce((sum, m) => sum + cents(m.receipts), 0);
  const costs = recent.reduce((sum, m) => sum + cents(m.payouts), 0);
  return {
    income: income / 100,
    costs: costs / 100,
    projected: (cents(report.available) + Math.round((income * percent) / 100) - costs) / 100,
  };
}
function csv(rows: (string | number)[][]) {
  return rows.map((row) => row.map((v) => (typeof v === 'number' ? String(v) : cell(v))).join(',')).join('\r\n');
}
export function reportCSV(r: FundReport, name: string, percent: number) {
  const c = r.committee;
  return csv([
    ['Welfare fund', name],
    ['Generated UTC', new Date(r.generated).toISOString()],
    ['All-time collections KES', Number(r.collected)],
    ['All-time payouts KES', Number(r.paid)],
    ['Balance KES', Number(r.balance)],
    ['Reserved KES', Number(r.reserved)],
    ['Available KES', Number(r.available)],
    ['Open requests', r.pending],
    ['Month (Nairobi, last month partial)', 'Collected KES', 'Paid KES', 'Net KES'],
    ...r.months.map((m) => [m.month, m.receipts, m.payouts, (cents(m.receipts) - cents(m.payouts)) / 100]),
    [
      'Committee during displayed months',
      'Requests reviewed',
      'Reviewers',
      'Approval votes',
      'Rejection votes',
      'Mean hours to vote',
    ],
    ['Totals', c.reviewed, c.reviewers, c.approvals, c.rejections, c.hours ?? 'No votes'],
    ['Three-month scenario', 'Collections % of preceding three closed months', 'Projected available KES'],
    ['Payouts repeat preceding three closed months', percent, forecast(r, percent).projected],
  ]);
}
export function arrearsCSV(accounts: Account[], name: string) {
  return csv([
    ['Scheme', name],
    ['Member', 'As of', 'Since', 'Paid KES', 'Arrears KES', 'Due including current month KES', 'Advance KES'],
    ...accounts.map((a) => {
      const d = schedule(a);
      return [a.member_name, a.today, a.start_month, Number(a.paid), d.arrears, d.outstanding, d.credit];
    }),
  ]);
}
export function saveCSV(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
