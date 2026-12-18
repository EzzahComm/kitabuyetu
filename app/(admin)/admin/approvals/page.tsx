'use client';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { adminFetch } from '@/hooks/use-admin';
import { useAuth } from '@/lib/auth/context';
import type { FinanceBatch } from '@/lib/services/finance-reviews';

const endpoint = '/api/admin/approvals';
const labels = { submit: 'Submit for review', approve: 'Approve finance scope', reject: 'Reject batch' };
function Batch({ item, refresh }: { item: FinanceBatch; refresh: () => Promise<unknown> }) {
  const { batch, scope, requestId } = item;
  const [reference, setReference] = useState('');
  const [action, choose] = useState<keyof typeof labels>();
  const save = useMutation({
    mutationFn: (selected: keyof typeof labels) =>
      adminFetch(endpoint, { method: 'POST', json: { requestId, batch, scope, reference, action: selected } }),
    retry: false,
    onSuccess: async () => {
      choose(undefined);
      setReference('');
      await refresh();
    },
  });
  return (
    <Card>
      <CardContent className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">
            {batch} · {item.title}
          </h2>
          <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{item.status}</span>
        </div>
        <p className="text-2xl font-semibold tabular-nums">
          KES {item.kes.toLocaleString('en-KE')}{' '}
          <span className="text-sm font-normal text-muted-foreground">across {item.count} payments</span>
        </p>
        <p className="text-sm leading-relaxed">{item.proposal}</p>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Evidence and review history ({item.history.length})</summary>
          <p className="mt-3">Case fingerprint · SHA-256</p>
          <code className="break-all text-xs">{item.fingerprint}</code>
          <ol>
            {item.history.map((e) => (
              <li key={e.actor} className="mt-3 break-all border-t pt-3">
                <strong>{{ submit: 'Submitted', approve: 'Approved', reject: 'Rejected' }[e.action]}</strong> ·{' '}
                {new Date(e.recorded_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT
                <br />
                Record {e.evidence_ref}
                <br />
                Officer {e.actor}
              </li>
            ))}
          </ol>
        </details>
        {!!item.actions.length && (
          <div className="space-y-3 border-t pt-4">
            <label className="block text-sm font-medium">
              Restricted evidence or decision reference
              <Input
                className="mt-2"
                placeholder="Record ID only"
                value={reference}
                maxLength={96}
                disabled={save.isPending}
                onChange={(e) => {
                  setReference(e.target.value);
                  choose(undefined);
                }}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {item.actions.map((a) => (
                <Button
                  key={a}
                  variant={a === 'reject' ? 'outline' : 'default'}
                  disabled={save.isPending || !reference.trim()}
                  onClick={() => choose(a)}
                >
                  {labels[a]}
                </Button>
              ))}
            </div>
            {action && (
              <div className="space-y-3 rounded-lg bg-muted p-4 text-sm">
                <p>
                  Confirm “{labels[action]}” for batch {batch}. I have checked the evidence and my authority. This entry
                  is permanent.
                </p>
                <Button disabled={save.isPending} onClick={() => save.mutate(action)}>
                  Confirm {action}
                </Button>
                <Button variant="ghost" disabled={save.isPending} onClick={() => choose(undefined)}>
                  Cancel
                </Button>
              </div>
            )}
            {save.error && <p role="alert">{save.error.message}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ApprovalCentre() {
  const { user } = useAuth();
  const reviews = useQuery({
    queryKey: ['finance-reviews', user?.id],
    queryFn: () => adminFetch<FinanceBatch[]>(endpoint),
    enabled: !!user,
    retry: false,
    gcTime: 0,
  });
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Approval Centre"
        description="Finance review only. Production authorization and group officer checks remain separate."
        actions={
          <Button variant="outline" disabled={reviews.isFetching} onClick={() => reviews.refetch()}>
            Refresh
          </Button>
        }
      />
      {reviews.error ? (
        <p role="alert">{reviews.error.message}</p>
      ) : !reviews.data ? (
        <p role="status">Loading assigned batches…</p>
      ) : (
        <>
          <div className="space-y-2 rounded-xl border bg-muted/40 p-5">
            <p className="text-xs font-semibold tracking-wide">{reviews.data[0]?.requestId} · M-PESA CONTRIBUTIONS</p>
            <p className="text-sm">
              The provider statement was unavailable. Compare the stored callback, STK query and ledger against the
              restricted records. Verify group authority and separation of duties for each batch.
            </p>
            <p className="text-sm font-medium">No funds move, postings change or customer messages go out here.</p>
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {reviews.data.map((item) => (
              <Batch key={item.scope} item={item} refresh={reviews.refetch} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
