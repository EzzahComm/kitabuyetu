'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpRight, RefreshCw } from 'lucide-react';
import { useAuth } from '@/lib/auth/context';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import type { Operations } from '@/lib/services/enterprise-operations';

function time(value: string | null) {
  return value
    ? new Date(value).toLocaleString('en-KE', {
        timeZone: 'Africa/Nairobi',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'No record';
}
function Panel({ title, href, children }: { title: string; href?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-5 shadow-sm">
      <h2 className="mb-3 font-semibold">
        {href ? (
          <Link href={href} className="inline-flex items-center gap-2 hover:underline">
            {title}
            <ArrowUpRight size={16} />
          </Link>
        ) : (
          title
        )}
      </h2>
      {children}
    </section>
  );
}
function Line({ label, value, warn = false }: { label: string; value: ReactNode; warn?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b py-2 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className={warn ? 'font-semibold text-amber-700 dark:text-amber-400' : 'font-medium tabular-nums'}>
        {value}
      </span>
    </div>
  );
}
function Flag({ on }: { on: boolean }) {
  return (
    <span
      className={
        'inline-block rounded-full px-2 py-0.5 text-xs ' +
        (on ? 'bg-teal-100 text-teal-900' : 'bg-muted text-muted-foreground')
      }
    >
      {on ? 'Enabled' : 'Off'}
    </span>
  );
}
const books: Record<string, string> = {
  success: 'Customer Success',
  finance: 'Management & Finance',
  marketing: 'Marketing',
};
function Summary({ data: d }: { data: Operations }) {
  const total = Object.values(d.jobs).reduce((a, b) => a + b, 0);
  const w = d.wa,
    s = d.social;
  const issues = [
    [d.review, 'invoices awaiting review'],
    [d.overdue, 'overdue invoices'],
    [d.risk, 'at-risk or critical accounts'],
    [d.unresolved, 'unresolved integration reservations'],
    [d.stuck, 'unconfirmed publishing handoffs'],
    [total, 'failed jobs in the last ' + Math.min(30, d.days) + ' days'],
  ] as const;
  const alerts = issues.filter(([n]) => n > 0);
  const percent = d.customers ? Math.round((d.ready / d.customers) * 100) : null;
  const cards = [
    ['Active organisations', d.customers, d.trials + ' on trial'],
    ['Setup complete', percent === null ? '—' : percent + '%', d.ready + ' of ' + d.customers + ' organisations'],
    [
      'M-Pesa receipts',
      Number(d.receipts).toLocaleString('en-KE', { style: 'currency', currency: 'KES' }),
      'Last ' + d.days + ' days',
    ],
    ['Invoices settled', d.settled, 'Last ' + d.days + ' days'],
  ] as const;
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Updated {time(d.as_of)} EAT · Current counts unless a period is shown
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value, note], i) => (
          <section
            key={label}
            className={'min-w-0 rounded-xl border p-4 shadow-sm ' + (i === 0 ? 'bg-teal-950 text-white' : 'bg-card')}
          >
            <h2 className="text-sm font-medium">{label}</h2>
            <p className="my-2 break-words text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
            <p className="text-xs opacity-80">{note}</p>
          </section>
        ))}
      </div>
      {alerts.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <h2 className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={17} />
            Needs attention
          </h2>
          <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {alerts.map(([n, label]) => (
              <li key={label}>
                <strong>{n}</strong> {label}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Customer health" href="/admin/organizations">
          <Line label="Scheduled assessments" value={<Flag on={d.flags.health} />} />
          <Line label="At risk or critical" value={d.risk} warn={!!d.risk} />
          <Line label="No assessment" value={d.missing} />
          <Line label="Assessment older than 36 hours" value={d.stale} warn={!!d.stale} />
          <p className="mt-3 text-xs text-muted-foreground">
            Setup and risk use the latest assessment for active subscriptions. Unassessed accounts remain in the setup
            total.
          </p>
        </Panel>
        <Panel title="Subscription billing" href="/admin/billing-admin">
          <Line label="Awaiting review" value={d.review} warn={!!d.review} />
          <Line label="Past due outside review" value={d.overdue} warn={!!d.overdue} />
          <Line label="Recorded receipts" value={'Last ' + d.days + ' days'} />
          <p className="mt-3 text-xs text-muted-foreground">
            Receipts include partial payments. Settlement counts use invoice settlement dates. These totals do not
            confirm bank reconciliation.
          </p>
        </Panel>
        <Panel title={'WhatsApp · last ' + d.days + ' days'}>
          <Line label="Lifecycle sends" value={<Flag on={d.flags.whatsapp} />} />
          <Line label="Queued or dispatching" value={(w.queued ?? 0) + (w.dispatching ?? 0)} />
          <Line label="Accepted or sent" value={(w.accepted ?? 0) + (w.sent ?? 0)} />
          <Line label="Delivered, including read" value={(w.delivered ?? 0) + (w.read ?? 0)} />
          <Line label="Read" value={w.read ?? 0} />
          <Line label="Failed or unknown" value={(w.failed ?? 0) + (w.unknown ?? 0)} warn={!!(w.failed || w.unknown)} />
        </Panel>
        <Panel title="Social review" href="/admin/marketing/social">
          <Line label="Draft generation" value={<Flag on={d.flags.social} />} />
          <Line label="Awaiting review" value={s.review ?? 0} />
          <Line label="Approved and waiting" value={s.approved ?? 0} />
          <Line label="Zapier handoff" value={<Flag on={d.flags.handoff} />} />
          <Line label="Sending" value={s.sending ?? 0} />
          <Line
            label={'Accepted / exported from approvals in ' + d.days + ' days'}
            value={(s.accepted ?? 0) + ' / ' + (s.exported ?? 0)}
          />
          <p className="mt-2 text-xs text-muted-foreground">Verify publication separately in Metricool.</p>
        </Panel>
        <Panel title="Integration activity">
          {d.deliveries.map((row) => (
            <div key={row.destination} className="mb-4">
              <Line
                label={row.destination === 'slack' ? 'Slack' : 'ClickUp'}
                value={<Flag on={row.destination === 'slack' ? d.flags.slack : d.flags.clickup} />}
              />
              <Line label="Last processed lifecycle event" value={time(row.last)} />
              <Line label="Outstanding events" value={row.pending} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Flags show configuration only. Processed events can include skipped alerts.
          </p>
        </Panel>
        <Panel title="Google Sheets">
          <Line label="Scheduled sync" value={<Flag on={d.flags.sheets} />} />
          <p className="my-3 text-sm font-medium">Last confirmed refresh · EAT</p>
          {d.sheets.map((row) => (
            <Line
              key={row.book}
              label={books[row.book]}
              value={time(row.last)}
              warn={d.flags.sheets && (!row.last || Date.parse(d.as_of) - Date.parse(row.last) > 1800000)}
            />
          ))}
          <p className="mt-3 text-xs text-muted-foreground">
            Refreshes run every 15 minutes when enabled. Successful job logs are retained for seven days.
          </p>
        </Panel>
      </div>
      <Panel title={'Automation failures · last ' + Math.min(d.days, 30) + ' days'} href="/admin/monitoring">
        {total ? (
          Object.entries(d.jobs).map(([key, n]) => <Line key={key} label={key.replaceAll('_', ' ')} value={n} warn />)
        ) : (
          <p className="text-sm text-muted-foreground">No failed lifecycle jobs in retained queue history.</p>
        )}
      </Panel>
    </>
  );
}

export default function OperationsPage() {
  const { user } = useAuth();
  const [days, setDays] = useState(30);
  const allowed = user?.platformRole === 'super_admin' || user?.platformRole === 'ceo';
  const query = useQuery({
    queryKey: ['admin', 'operations', user?.id, days],
    enabled: allowed,
    queryFn: () => adminFetch<Operations>('/api/admin/operations?days=' + days),
    retry: false,
    refetchInterval: 60000,
    gcTime: 0,
  });
  if (!allowed) return <p className="p-6">Management access required.</p>;
  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Enterprise operations</h1>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reporting period"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          >
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                Last {n} days
              </option>
            ))}
          </select>
          <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCw className={query.isFetching ? 'animate-spin' : ''} size={15} />
            Refresh
          </Button>
        </div>
      </div>
      {query.isError ? (
        <p role="alert">Unable to load operations. Check access and refresh.</p>
      ) : query.data ? (
        <Summary data={query.data} />
      ) : (
        <p role="status">Loading enterprise operations…</p>
      )}
    </main>
  );
}
