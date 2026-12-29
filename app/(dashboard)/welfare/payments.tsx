'use client';
import { useWords } from './language';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { formatKES } from '@/lib/utils';
import type { PaymentAttempt, PaymentPage, PaymentFilter } from '@/lib/welfare/payments';

const labels: Record<PaymentAttempt['state'], string> = {
  pending: 'Awaiting confirmation',
  initiated: 'Prompt started',
  credited: 'Credited to welfare',
  failed: 'Failed',
  cancelled: 'Cancelled',
  timeout: 'Timed out',
  reversed: 'Reversed',
  stale: 'Delayed over 15 minutes',
  unmatched: 'Completed without a matching credit',
};
const time = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
export function Payments({ filter, group, user }: { filter: PaymentFilter; group: string; user: string }) {
  const tr = useWords();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['welfare', 'payments', group, user, filter, page],
    queryFn: () => api.get<PaymentPage>('/welfare/payments?filter=' + filter + '&page=' + page),
    refetchInterval: filter === 'mine' && page === 1 ? 15000 : 60000,
    retry: 1,
  });
  return (
    <div className="space-y-2 py-2 text-sm">
      <p>
        {tr(
          'All schemes · Nairobi time. If you were charged without a credit, share the checkout reference privately with an officer before paying again.',
        )}
      </p>
      {query.isError ? (
        <p role="alert">{tr('Could not load payments.')}</p>
      ) : !query.data ? (
        <p role="status">{tr('Checking payments…')}</p>
      ) : !query.data.items.length ? (
        <p>{tr('No matching payments on this page.')}</p>
      ) : (
        <ul className="divide-y">
          {query.data.items.map((item) => (
            <li key={item.id} className="space-y-1 py-3 wrap-anywhere">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>
                  {formatKES(Number(item.amount))} · {item.scheme}
                </strong>
                <span className={item.state === 'credited' ? 'text-green-700' : 'font-medium'}>
                  {tr(labels[item.state])}
                </span>
              </div>
              <p>{time.format(new Date(item.started))}</p>
              <p className="text-xs text-muted-foreground">
                {tr('Checkout reference')} <code className="select-all">{item.reference}</code>
              </p>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {tr('Refresh payments')}
        </Button>
        {page > 1 && (
          <Button type="button" variant="outline" onClick={() => setPage(page - 1)}>
            {tr('Previous')}
          </Button>
        )}
        <span>
          {tr('Page')} {page}
        </span>
        {query.data?.more && (
          <Button type="button" variant="outline" onClick={() => setPage(page + 1)}>
            {tr('Next')}
          </Button>
        )}
      </div>
    </div>
  );
}
