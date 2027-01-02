'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import type { Order } from '@/lib/enterprise-shop';
import { Button } from '@/components/ui/button';

export function ShopOrders({ path, dirty }: { path: string; dirty: boolean }) {
  const [before, page] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, report] = useState('');
  const orders = useQuery({
    queryKey: ['shop-orders', path, before],
    queryFn: () => adminApi.get<Order[]>(path + (before ? '?before=' + before : '')),
    gcTime: 0,
    refetchInterval: 60000,
  });
  async function change(id: string, status: string) {
    if (
      !window.confirm('Mark order ' + status + '? Confirming deducts stock. Cancelling a confirmed order restores it.')
    )
      return;
    setBusy(true);
    report('');
    try {
      await adminApi.post(path, { id, status });
      window.location.reload();
    } catch (e) {
      report(getErrorMessage(e));
      setBusy(false);
      void orders.refetch();
    }
  }
  return (
    <div className="grid gap-3">
      <div className="flex justify-between items-center">
        <strong>Order inbox</strong>
        <Button variant="outline" onClick={() => orders.refetch()}>
          Refresh
        </Button>
      </div>
      <p>
        Check the buyer’s details and delivery costs before confirming. These requests do not collect payment. Stock
        changes on confirmation. Updating an order reloads the editor.
      </p>
      {dirty && <p>Save your edits before processing orders.</p>}
      {(error || orders.isError) && <p role="alert">{error || 'Could not load orders.'}</p>}
      {orders.isLoading && <p>Loading orders…</p>}
      {orders.data?.length === 0 && <p>No orders on this page.</p>}
      {orders.data?.map((o) => (
        <article key={o.id} className="grid gap-2 rounded-xl border p-4 break-words">
          <strong>
            #{o.id.slice(0, 8)} · {o.status} · {o.channel}
          </strong>
          <span>
            {new Date(o.created_at).toLocaleString('en-KE')} ·{' '}
            <a className="underline" href={'tel:' + o.contact}>
              {o.contact}
            </a>
          </span>
          {o.items.map((i) => (
            <div key={i.id}>
              {i.quantity} × {i.name} at KES {i.price}
            </div>
          ))}
          <b>
            KES{' '}
            {(o.items.reduce((sum, i) => sum + Math.round(Number(i.price) * 100) * i.quantity, 0) / 100).toLocaleString(
              'en-KE',
            )}{' '}
            before delivery
          </b>
          <p>{o.notes}</p>
          {['confirmed', 'pending'].includes(o.status) && (
            <fieldset disabled={dirty || busy} className="flex flex-wrap gap-2">
              <Button onClick={() => change(o.id, o.status === 'pending' ? 'confirmed' : 'fulfilled')}>
                {o.status === 'pending' ? 'Confirm order' : 'Mark fulfilled'}
              </Button>
              <Button variant="outline" onClick={() => change(o.id, 'cancelled')}>
                Cancel order
              </Button>
            </fieldset>
          )}
        </article>
      ))}
      {orders.data?.length === 50 && <Button onClick={() => page(orders.data?.[49]?.id ?? '')}>Older orders</Button>}
      {before && <Button onClick={() => page('')}>Latest orders</Button>}
    </div>
  );
}
