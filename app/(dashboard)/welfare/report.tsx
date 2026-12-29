'use client';
import { useWords } from './language';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { formatKES } from '@/lib/utils';
import { forecast, reportCSV, saveCSV, type FundReport } from '@/lib/welfare/report';

export function Report({ group, user, scheme, name }: { group: string; user: string; scheme: string; name: string }) {
  const tr = useWords();
  const [open, setOpen] = useState(false);
  const [percent, setPercent] = useState(100);
  const query = useQuery({
    queryKey: ['welfare', 'report', group, user, scheme],
    queryFn: () => api.get<FundReport>('/welfare/report?schemeId=' + scheme),
    enabled: open,
    gcTime: 0,
  });
  const r = query.data;
  const c = r?.committee;
  const scenario = r && forecast(r, percent);
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? tr('Close financial report') : tr('Financial report & forecast')}
      </Button>
      {open &&
        (query.isError ? (
          <Button onClick={() => void query.refetch()}>{tr('Retry report')}</Button>
        ) : !r || !c || !scenario ? (
          <p role="status">{tr('Preparing report…')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold wrap-anywhere">
                {name} · {new Date(r.generated).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT
              </h2>
              <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
                {tr('Refresh report')}
              </Button>
              <Button onClick={() => saveCSV(reportCSV(r, name, percent), 'welfare-' + scheme + '.csv')}>
                {tr('Download statement (CSV)')}
              </Button>
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {Object.entries({
                Collected: r.collected,
                'Paid out': r.paid,
                Balance: r.balance,
                Reserved: r.reserved,
                Available: r.available,
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{tr(key)}</dt>
                  <dd className="font-semibold wrap-anywhere">{formatKES(value)}</dd>
                </div>
              ))}
            </dl>
            <div className="overflow-auto">
              <table className="w-full whitespace-nowrap text-right tabular-nums">
                <caption className="text-left">{tr('Monthly activity in KES · current month incomplete')}</caption>
                <thead>
                  <tr>
                    <th className="text-left">{tr('Month')}</th>
                    <th>{tr('Collected')}</th>
                    <th>{tr('Paid out')}</th>
                    <th>{tr('Net')}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.months.map((m) => (
                    <tr className="border-t" key={m.month}>
                      <th className="py-2 text-left font-medium">{m.month}</th>
                      {[m.receipts, m.payouts, m.receipts - m.payouts].map((n, i) => (
                        <td key={i} className="pl-3">
                          {n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className="font-semibold">{tr('Committee activity during these months')}</h3>
            <p>
              {c.reviewers} {tr('officers reviewed')} {c.reviewed} {tr('requests ·')} {c.approvals}{' '}
              {tr('approval votes ·')} {c.rejections} {tr('rejection votes.')}{' '}
              {c.hours !== null && (
                <>
                  {tr('Mean time from submission to each vote was')} {c.hours} {tr('hours.')}{' '}
                </>
              )}
              {r.pending} {tr('requests currently await review.')}
            </p>
            <div className="space-y-2 rounded-lg bg-muted p-3">
              <h3 className="font-semibold">{tr('Three-month outlook')}</h3>
              <p>
                {tr('The last three complete months brought in')} {formatKES(scenario.income)} {tr('and paid out')}{' '}
                {formatKES(scenario.costs)}
                {tr('. This estimate repeats those payouts and keeps approved awards reserved.')}
              </p>
              <label className="block">
                {tr('Expected collections relative to those months')}
                <select
                  className="ml-2 rounded border bg-background p-2"
                  value={percent}
                  onChange={(e) => setPercent(Number(e.target.value))}
                >
                  {[0, 50, 75, 100, 125].map((n) => (
                    <option key={n} value={n}>
                      {n}%
                    </option>
                  ))}
                </select>
              </label>
              <p aria-live="polite" className="font-semibold">
                {scenario.projected < 0 ? tr('Projected shortfall') : tr('Projected available funds')} ·{' '}
                {formatKES(Math.abs(scenario.projected))}
              </p>
              {scenario.income === 0 && scenario.costs === 0 && (
                <p>{tr('No activity in the baseline period. This estimate holds available funds flat.')}</p>
              )}
            </div>
          </>
        ))}
    </div>
  );
}
