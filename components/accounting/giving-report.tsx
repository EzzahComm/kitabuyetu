import { useState } from 'react';
import type { Gift } from '@/lib/utils/dues';
import { givingReport, yearLabel, type Totals } from '@/lib/utils/giving-report';

const money = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function Table({
  title,
  rows,
  total,
  balances = false,
}: {
  title: string;
  rows: [string, string, Totals][];
  total: Totals;
  balances?: boolean;
}) {
  const cells = (t: Totals) => (
    <>
      {!balances && <td>{money.format(t.received / 100)}</td>}
      <td>{money.format(t.pledged / 100)}</td>
      <td>{money.format(t.applied / 100)}</td>
      <td>{money.format(t.outstanding / 100)}</td>
    </>
  );
  return (
    <section className="overflow-x-auto">
      <h4 className="my-2 font-semibold">{title}</h4>
      {rows.length ? (
        <table className="w-full text-right text-sm tabular-nums [&_td]:p-2 [&_th]:p-2 [&_tr]:border-b">
          <thead className="bg-muted">
            <tr>
              <th className="text-left">{title}</th>
              {!balances && <th>Received</th>}
              <th>Pledged</th>
              <th>Applied</th>
              <th>Outstanding</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, label, t]) => (
              <tr key={key}>
                <th scope="row" className="text-left font-normal">
                  {label}
                </th>
                {cells(t)}
              </tr>
            ))}
          </tbody>
          <tfoot className="font-semibold">
            <tr>
              <th className="text-left">Total</th>
              {cells(total)}
            </tr>
          </tfoot>
        </table>
      ) : (
        <p>{balances ? 'No outstanding pledges in this selection.' : 'No matching activity.'}</p>
      )}
    </section>
  );
}
export function GivingReport({ gifts, names }: { gifts: Gift[]; names: Map<string, string> }) {
  const [category, setCategory] = useState('Happy Dollar'),
    [type, setType] = useState(''),
    [year, setYear] = useState(''),
    [month, setMonth] = useState('');
  const report = givingReport(gifts, names, category, type, year, month);
  const filter = (label: string, values: string[], value: string, set: (v: string) => void) => (
    <label>
      {label}
      <select
        className="block w-full rounded-md border bg-background p-2"
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">All</option>
        {[...new Set(values)].sort().map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const periods = (map: Map<string, Totals>) =>
    [...map.keys()]
      .sort()
      .reverse()
      .map((k): [string, string, Totals] => [k, k, map.get(k)!]);
  return (
    <div className="space-y-4 py-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {filter('Category', ['Happy Dollar', ...gifts.map((g) => g.category)], category, setCategory)}
        {filter('Contributor type', ['Member', 'Non-member'], type, setType)}
        {filter(
          'Rotary year',
          gifts.map((g) => yearLabel(g.date)),
          year,
          (v) => {
            setYear(v);
            setMonth('');
          },
        )}
        {filter(
          'Month',
          gifts.filter((g) => !year || yearLabel(g.date) === year).map((g) => g.date.slice(0, 7)),
          month,
          setMonth,
        )}
      </div>
      <p>
        Amounts in KES. Received includes direct gifts and pledge payments by receipt date. Pledges are grouped by date
        made. Applied includes all payments against those pledges through today. Outstanding is voluntary and creates no
        arrears. Rotary years run July through June.
      </p>
      <Table title="Contributor" total={report.total} rows={[...report.people].map(([id, t]) => [id, t.label, t])} />
      <Table
        title="Outstanding pledges"
        balances
        total={report.total}
        rows={report.open.map((o) => [o.id, o.label, o.totals])}
      />
      <Table title="Month" total={report.total} rows={periods(report.months)} />
      <Table title="Rotary year" total={report.total} rows={periods(report.years)} />
    </div>
  );
}
