'use client';
import { useQuery, useMutation } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
type Row = {
  id: string;
  payment: string;
  reference: string;
  receipt: string;
  amount: number;
  state: string | null;
  own: boolean;
  destination: string;
  request_id: string;
  payout_receipt: string;
  journal_id: string;
  decided_at: string;
  maker: string;
  checker: string;
};
const money = (n: number) => 'KES ' + n.toLocaleString('en-KE');
const path = '/safia-settlements';
export function SafiaSettlements() {
  const query = useQuery<{ enabled: boolean; destination: string | null; rows: Row[]; history: Row[] }>({
    queryKey: ['admin', path],
    queryFn: () => adminApi.get(path),
    retry: false,
    refetchInterval: 30000,
  });
  const mutation = useMutation({
    mutationFn: (body: object) => adminApi.post(path, body),
    onSettled: async () => {
      await query.refetch();
    },
  });
  const data = query.data;
  if (!data)
    return <p>{query.isError ? 'Settlement queue unavailable. Check platform access.' : 'Loading settlements…'}</p>;
  function act(action: string, r: Row) {
    if (
      action === 'approve' &&
      !window.confirm('Send ' + money(r.amount) + ' to ' + r.destination + ' for ' + r.reference + ' via M-Pesa?')
    )
      return;
    mutation.mutate({ action, id: r.id || r.payment, destination: data?.destination || undefined });
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Safia · M-Pesa settlements</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-xl font-semibold">
          {money(data.rows.reduce((n, r) => n + r.amount, 0))} awaiting reconciliation
        </p>
        <p>
          {data.destination || 'No verified payout recipient.'} ·{' '}
          {data.enabled ? 'Transfers enabled' : 'Transfers disabled'}
        </p>
        <p>
          Each request needs approval from a second super administrator. Only a matching M-Pesa receipt clears the
          balance.
        </p>
        {mutation.isError && (
          <p role="alert">Action could not be confirmed. Refresh and check the status before trying again.</p>
        )}
        {!data.rows.length && <p>No outstanding collections.</p>}
        {data.rows.map((r) => (
          <div key={r.payment} className="flex flex-wrap items-center justify-between gap-3 border-t py-3">
            <div>
              <strong>
                {money(r.amount)} · {r.reference}
              </strong>
              <p>
                Collection {r.receipt} · {r.state || 'Available'}
              </p>
              {r.destination && <p>Recipient {r.destination}</p>}
              {['sending', 'review'].includes(r.state || '') && (
                <p className="break-all">Reserved · Check M-Pesa before taking further action. {r.request_id}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!r.state && (
                <Button disabled={mutation.isPending || !data.destination} onClick={() => act('request', r)}>
                  Request payout
                </Button>
              )}
              {r.state === 'requested' &&
                (r.own ? (
                  <span>Awaiting second reviewer</span>
                ) : (
                  <>
                    <Button variant="outline" disabled={mutation.isPending} onClick={() => act('reject', r)}>
                      Reject
                    </Button>
                    <Button
                      disabled={mutation.isPending || !data.enabled || r.destination !== data.destination}
                      onClick={() => act('approve', r)}
                    >
                      Approve and send
                    </Button>
                  </>
                ))}
              {r.state === 'confirmed' && (
                <Button disabled={mutation.isPending} onClick={() => act('post', r)}>
                  Retry Bookkeeper posting
                </Button>
              )}
            </div>
          </div>
        ))}
        <details>
          <summary>Recent decisions ({data.history.length})</summary>
          {data.history.map((r) => (
            <div className="break-all border-t py-2" key={r.reference + r.decided_at}>
              {r.reference} · {money(r.amount)} · {r.state} · {new Date(r.decided_at).toLocaleString()}
              <p>
                Requested by {r.maker} · Reviewed by {r.checker}
              </p>
              {r.journal_id && (
                <p>
                  M-Pesa {r.payout_receipt} · Journal {r.journal_id}
                </p>
              )}
            </div>
          ))}
        </details>
      </CardContent>
    </Card>
  );
}
