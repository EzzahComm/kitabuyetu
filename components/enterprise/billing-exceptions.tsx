'use client';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';

export function BillingExceptions({ id }: { id: string }) {
  const query = useQuery({
    queryKey: ['admin', 'enterprise-billing-exceptions', id],
    queryFn: () =>
      adminApi.get<{ exceptions: { reference: string; issue: string }[] }>(
        '/organizations/' + id + '/billing-exceptions',
      ),
    retry: false,
  });
  if (query.isError) return <p role="alert">Payment checks are unavailable.</p>;
  if (!query.data?.exceptions.length) return null;
  return (
    <aside className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <h2 className="font-semibold">Payments to reconcile</h2>
      <ul>
        {query.data.exceptions.map((row) => (
          <li key={row.reference}>
            {row.reference} · {row.issue}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm">Compare the invoice with the M-Pesa statement before requesting further payment.</p>
    </aside>
  );
}
