'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Panel, Feedback, Field, selectStyle, kes, when, useCommand } from './common';

const outcomes = {
  duplicate: 'Payment already accounted for',
  no_debit: 'Provider confirmed no debit',
  external_refund: 'External refund confirmed',
};
const decisions = {
  more_evidence: 'More evidence needed',
  wrong_outcome: 'Proposed outcome disputed',
  approve: 'Closed without wallet credit',
};
type Case = {
  id: string;
  wallet_id: string;
  cents: string;
  observed_at: string;
  environment: string;
  kind: string;
  own_payment: boolean;
  own_review: boolean | null;
  review_id: string | null;
  evidence_id: string | null;
  outcome: keyof typeof outcomes | null;
  decision: keyof typeof decisions | null;
  decided_at: string | null;
  requested_at: string | null;
};
type Queue = { items: Case[]; next: string | null };

export function Disputes({ scope }: { scope: string }) {
  const [view, setView] = useState<'open' | 'closed'>('open');
  const [pages, setPages] = useState<string[]>([]);
  const after = pages.at(-1);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['communications', scope, 'disputes', view, after],
    queryFn: () => adminApi.get<Queue>('/communications/disputes?view=' + view + (after ? '&after=' + after : '')),
    retry: false,
  });
  return (
    <Panel title="M-Pesa disputes">
      <div className="flex flex-wrap gap-2">
        {(['open', 'closed'] as const).map((v) => (
          <Button
            key={v}
            size="sm"
            variant={v === view ? 'default' : 'outline'}
            aria-pressed={v === view}
            onClick={() => {
              setView(v);
              setPages([]);
            }}
          >
            {v === 'open' ? 'Needs review' : 'Closed'}
          </Button>
        ))}
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          Refresh cases
        </Button>
      </div>
      {isLoading && <p role="status">Loading payment cases…</p>}
      {error && <p role="alert">{error.message}</p>}
      {data && !data.items.length && (
        <p>
          {after ? 'No more cases.' : view === 'open' ? 'No open payment disputes.' : 'No closed payment disputes.'}
        </p>
      )}
      {data?.items.map((item) => (
        <Dispute key={[item.id, item.review_id, item.decision].join('/')} item={item} scope={scope} />
      ))}
      <div className="flex gap-2">
        {after && (
          <Button variant="outline" onClick={() => setPages((p) => p.slice(0, -1))}>
            Previous cases
          </Button>
        )}
        {data?.next && (
          <Button variant="outline" onClick={() => setPages((p) => [...p, data.next!])}>
            Next cases
          </Button>
        )}
      </div>
    </Panel>
  );
}

function Dispute({ item: r, scope }: { item: Case; scope: string }) {
  const command = useCommand(scope, '/communications', true);
  const pending = !!r.review_id && !r.decision;
  const closed = r.decision === 'approve';
  return (
    <details className="rounded-lg border px-4 py-3">
      <summary className="cursor-pointer">
        <span className="font-semibold tabular-nums">{kes(r.cents)}</span> ·{' '}
        {r.kind === 'unbound' ? 'Missing checkout' : r.kind + ' conflict'} · {when(r.observed_at)} · {r.environment}
        <span className="ml-2 inline-block rounded bg-muted px-2 py-1 text-xs font-medium">
          {closed
            ? 'Closed without credit'
            : pending
              ? 'Awaiting second review'
              : r.decision
                ? 'Returned for review'
                : 'New case'}
        </span>
      </summary>
      <div className="mt-4 space-y-3">
        <p className="break-all">
          Case {r.id}
          <br />
          Wallet {r.wallet_id}
        </p>
        {r.outcome && (
          <div className="rounded-md bg-muted p-3">
            <strong>{outcomes[r.outcome]}</strong>
            <p className="break-all">Finance evidence {r.evidence_id}</p>
            {r.requested_at && <p>Proposed {when(r.requested_at)}</p>}
            {r.decision && r.decided_at && (
              <p>
                {decisions[r.decision]} · {when(r.decided_at)}
              </p>
            )}
          </div>
        )}
        {!closed &&
          (r.own_payment ? (
            <p>Another administrator must review your payment.</p>
          ) : pending && r.own_review ? (
            <p>A different administrator must review your proposal.</p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                command.mutate(
                  pending
                    ? {
                        action: 'decide-dispute',
                        body: { topupId: r.id, reviewId: r.review_id, decision: f.get('decision'), verified: true },
                      }
                    : {
                        action: 'propose-dispute',
                        body: {
                          topupId: r.id,
                          outcome: f.get('outcome'),
                          evidenceId: f.get('evidenceId'),
                          verified: true,
                        },
                      },
                );
              }}
            >
              <p>
                Check the provider statement and the original collection. Closing a dispute allows a new prompt. It
                never credits the wallet, moves the receipt or issues a refund.
              </p>
              {pending ? (
                <label className="block">
                  Review decision
                  <select className={selectStyle} name="decision" defaultValue="" required>
                    <option value="" disabled>
                      Choose a decision
                    </option>
                    <option value="more_evidence">Return for more evidence</option>
                    <option value="wrong_outcome">Return for a corrected outcome</option>
                    <option value="approve">Approve closure without credit</option>
                  </select>
                </label>
              ) : (
                <>
                  <label className="block">
                    Verified outcome
                    <select className={selectStyle} name="outcome" defaultValue="" required>
                      <option value="" disabled>
                        Choose an outcome
                      </option>
                      {Object.entries(outcomes)
                        .filter(([id]) => r.kind !== 'unbound' || id === 'no_debit')
                        .map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Field name="evidenceId" label="Finance evidence ID (UUID)" />
                  <p className="text-muted-foreground">
                    Use the restricted case record ID. Keep phone numbers, receipts and callback data out of this form.
                  </p>
                </>
              )}
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" required />
                {pending
                  ? 'I independently reviewed the evidence for this decision.'
                  : 'I checked the evidence and confirmed that no wallet credit is due.'}
              </label>
              <Button type="submit" disabled={command.isPending}>
                {pending ? 'Record decision' : 'Submit for second review'}
              </Button>
              <Feedback command={command} />
            </form>
          ))}
      </div>
    </details>
  );
}
