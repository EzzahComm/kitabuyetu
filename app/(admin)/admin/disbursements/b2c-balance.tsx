'use client';

import { useQuery, useMutation } from '@tanstack/react-query';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatKES, formatDateTime, getErrorMessage } from '@/lib/utils';

type Snapshot = {
  shortcode: string;
  environment: 'sandbox' | 'production';
  requestedAt?: number;
} & (
  | { state: 'confirmed'; utility: number; charges: number | null }
  | { state: 'idle' | 'pending' | 'timeout' | 'expired' | 'failed' }
);

const messages = {
  idle: 'Request a balance to check available funds.',
  pending: 'Waiting for Safaricom to confirm the balance…',
  timeout: 'Safaricom timed out. Request a new balance.',
  expired: 'The two-minute verification window has closed. Request a new balance.',
  failed: 'Safaricom did not return a usable balance. Try again.',
};

export function B2CBalance() {
  const url = '/api/admin/b2c-balance';
  const snapshot = useQuery({
    queryKey: ['admin', 'b2c-balance'],
    queryFn: () => adminFetch<Snapshot>(url),
    retry: false,
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.state === 'pending' ? 3000 : state.data?.state === 'confirmed' ? 5000 : false,
  });
  const refresh = useMutation({
    mutationFn: () => adminFetch(url, { method: 'POST' }),
    retry: false,
    onSuccess: async () => {
      await snapshot.refetch();
    },
  });
  const data = snapshot.data;
  const error = refresh.error ?? snapshot.error;
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Safaricom B2C float</h2>
          <Button
            variant="outline"
            size="sm"
            loading={refresh.isPending}
            disabled={data?.state === 'pending' && !snapshot.isError}
            onClick={() => refresh.mutate()}
          >
            Check balance
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Shared shortcode funds across groups. Checking the balance creates no payout or reservation.
        </p>
        <div role="status" className="space-y-2 text-sm">
          {data && (
            <p>
              {data.environment === 'sandbox' ? 'Sandbox' : 'Production'} · Shortcode {data.shortcode}
              {data.requestedAt && ' · Requested ' + formatDateTime(new Date(data.requestedAt).toISOString())}
            </p>
          )}
          {refresh.isPending ? (
            'Requesting balance…'
          ) : error ? (
            getErrorMessage(error)
          ) : !data ? (
            'Loading…'
          ) : data.state === 'confirmed' ? (
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt>Available utility funds</dt>
                <dd className="text-lg font-semibold tabular-nums">{formatKES(data.utility)}</dd>
              </div>
              <div>
                <dt>Charges account</dt>
                <dd className="text-lg font-semibold tabular-nums">
                  {data.charges === null ? 'Not reported' : formatKES(data.charges)}
                </dd>
              </div>
            </dl>
          ) : (
            messages[data.state]
          )}
        </div>
      </CardContent>
    </Card>
  );
}
