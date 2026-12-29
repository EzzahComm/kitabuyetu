'use client';
import { useWords, useSwahili } from './language';
import { Payments } from './payments';
import { useState } from 'react';
import { reviewFilters } from '@/lib/welfare/payments';
import { useQuery } from '@tanstack/react-query';
import { pilotChecks, type PilotSetup } from '@/lib/welfare/setup';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';

export function Setup({
  group,
  user,
  create,
  history,
}: {
  group: string;
  user: string;
  create: () => void;
  history: () => void;
}) {
  const tr = useWords();
  const sw = useSwahili();
  const [filter, setFilter] = useState<(typeof reviewFilters)[number] | null>(null);
  const query = useQuery({
    queryKey: ['welfare', 'setup', group, user],
    refetchInterval: 60000,
    queryFn: () => api.get<PilotSetup>('/welfare/setup'),
  });
  if (query.isError)
    return (
      <Button variant="outline" onClick={() => void query.refetch()}>
        {tr('Retry pilot checks')}
      </Button>
    );
  if (!query.data) return <p role="status">{tr('Checking group setup…')}</p>;
  const { payout, health, mode } = query.data;
  const checks = pilotChecks(query.data, sw);
  const done = checks.filter((item) => item.done).length;
  return (
    <>
      {(!query.data.ledger || !query.data.notices) && (
        <div role="alert" className="rounded-xl border border-amber-500 p-3 text-sm">
          <strong>{tr('Launch checks need attention')}</strong>
          {!query.data.ledger && (
            <p>
              {tr('Verify active cash account 1001 and welfare liability account 2102 before collecting payments.')}
            </p>
          )}
          {!query.data.notices && <p>{tr('Check migration 274 and enable both welfare notification triggers.')}</p>}
        </div>
      )}
      <section className="rounded-xl border p-4 text-sm">
        <h2 className="font-semibold">
          {tr('M-Pesa collections ·')} {tr(mode === 'off' ? 'paused' : mode)}
        </h2>
        <p>
          {health.stale} {tr('pending over 15 minutes ·')} {health.failed} {tr('failed in 24 hours ·')}{' '}
          {health.unmatched} {tr('unmatched completions')}
        </p>
        {(health.stale > 0 || health.unmatched > 0) && (
          <p role="alert" className="font-semibold text-destructive">
            {tr('Check provider records before retrying. Pause pilot expansion until these payments are reconciled.')}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {reviewFilters.map((kind) => (
            <Button
              key={kind}
              type="button"
              variant={filter === kind ? 'default' : 'outline'}
              aria-pressed={filter === kind}
              onClick={() => setFilter(filter === kind ? null : kind)}
            >
              {kind === 'stale' ? tr('Delayed') : kind === 'failed' ? tr('Failed (24h)') : tr('Unmatched')} (
              {health[kind]})
            </Button>
          ))}
        </div>
        {filter && <Payments key={filter} group={group} user={user} filter={filter} />}
      </section>
      <details className="rounded-xl border p-4 text-sm" open={done === 0}>
        <summary className="cursor-pointer font-semibold">
          {tr('Pilot checklist ·')} {done} {tr('of')} {checks.length} {tr('milestones reached')}
        </summary>
        <ul className="mt-3 divide-y">
          {checks.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">
                {item.done ? tr('✓ Done') : item.key === 'scheme' ? tr('Optional') : tr('Next')}
              </span>
              <span className="min-w-48 flex-1">
                {item.done && item.key === 'scheme' ? tr('Scheme created') : item.label}
              </span>
              {item.key === 'scheme' && !item.done && (
                <Button variant="outline" onClick={create}>
                  {tr('Create scheme')}
                </Button>
              )}
              {item.key === 'receipt' && item.done && (
                <Button variant="outline" onClick={history}>
                  {tr('Check receipts')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-muted-foreground">
          {payout.enabled
            ? sw
              ? `Majaribio ya kutuma malipo ya M-Pesa yamewashwa. Tumia shilingi kamili, angalau KES ${payout.minAmount}. Masharti kwa wapokeaji na viongozi bado yanatumika.`
              : `M-Pesa payout pilot enabled. Whole shillings only, minimum KES ${payout.minAmount}. Recipient and officer restrictions still apply.`
            : tr('M-Pesa payouts are outside this group’s current pilot access.')}
        </p>
        <Button variant="ghost" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {tr('Refresh checks')}
        </Button>
      </details>
    </>
  );
}
