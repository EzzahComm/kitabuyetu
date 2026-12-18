'use client';
import { useQuery } from '@tanstack/react-query';
import { adminFetch } from '@/hooks/use-admin';
import type { Snapshot } from '@/lib/services/commercial-snapshot';
import { snapshotMetrics } from '@/lib/billing/commercial';

const money = (value: string | number | null) =>
  value === null ? 'Unavailable' : 'KES ' + Number(value).toLocaleString('en-KE', { maximumFractionDigits: 3 });
export function Actuals({ load }: { load: (snapshot: Snapshot) => void }) {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin', 'billing', 'commercial'],
    queryFn: () => adminFetch<Snapshot>('/api/admin/billing/commercial'),
    refetchInterval: 60000,
    retry: 1,
  });
  const m = data && snapshotMetrics(data);
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Paid plans and monthly activity</h2>
        <button
          className="text-sm font-medium text-primary"
          type="button"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          {isFetching ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {isError ? (
        <p role="alert">Could not refresh financial records. Try again or use the manual model.</p>
      ) : data && m ? (
        <>
          <p className="text-sm">
            Current monthly plan value and activity since the first of the month through{' '}
            {new Date(data.as_of).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT. Updates every minute
            while open.
          </p>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries({
              'Paid group plans / month': data.groups,
              'Paid Enterprise / month': data.organizations,
              'Subscription receipts': data.subscriptions,
              'Enterprise receipts': data.enterprise,
              'Invoice receipts': data.invoices,
              'SMS top-up receipts': data.topups,
              'Withdrawal fees': data.fees,
              'WhatsApp net sales': data.wa_net,
              'Estimated SMS cost at known rates': data.sms_cost,
              'WhatsApp delivery cost': data.wa_cost,
              'Receipts and fees after messaging costs': m.afterMessaging,
            }).map(([label, v]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums">{money(v)}</dd>
              </div>
            ))}
          </dl>
          {!m.complete && (
            <p className="text-sm font-medium">
              Combined result and import unavailable.{' '}
              {data.enterprise === null ? 'Enterprise records unavailable. ' : ''}
              {data.wa_net === null ? 'WhatsApp ledger unavailable. ' : ''}
              {Number(data.unpriced) > 0 && `Missing provider rates for ${data.unpriced} SMS segments.`}
            </p>
          )}
          <p className="text-xs">
            Receipts include prepaid SMS purchases. WhatsApp sales exclude deposits, reversals and tax. SMS cost uses
            consumed segments at historical provider rates. This comparison excludes overhead and other direct costs and
            does not measure accounting profit.
          </p>
          {m.complete && (
            <button className="text-sm font-semibold text-primary" type="button" onClick={() => load(data)}>
              Use paid plans, fees and messaging costs in the model below
            </button>
          )}
        </>
      ) : (
        <p>Loading financial records…</p>
      )}
    </section>
  );
}
