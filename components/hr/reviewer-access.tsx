'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminFetch } from '@/hooks/use-admin';
import { useAuth } from '@/lib/auth/context';
import { Button } from '@/components/ui/button';
export function ReviewerAccess() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const permitted = user?.platformRole === 'super_admin';
  const qc = useQueryClient();
  const staff = useQuery({
    queryKey: ['hr-access'],
    enabled: permitted && open,
    queryFn: () => adminFetch<{ id: string; name: string; granted: boolean }[]>('/api/admin/hr/access'),
  });
  if (!permitted) return null;
  return (
    <details className="rounded-lg border p-4" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">HR reviewer access</summary>
      <p className="py-2 text-sm">
        Reviewers can manage applications, staff records and private HR documents. Eligible staff need an active
        employee record linked to a backoffice support account.
      </p>
      {!staff.data?.length && !staff.isLoading && <p>No eligible staff accounts.</p>}
      {staff.data?.map((s) => (
        <div className="flex items-center gap-3 py-1" key={s.id}>
          {s.name}
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await adminFetch('/api/admin/hr/access', { method: 'PUT', json: { id: s.id, grant: !s.granted } });
                await Promise.all([
                  qc.invalidateQueries({ queryKey: ['hr-access'] }),
                  qc.invalidateQueries({ queryKey: ['admin', 'careers', 'overview'] }),
                ]);
                setError('');
              } catch {
                setError('Could not update access.');
              } finally {
                setBusy(false);
              }
            }}
          >
            {s.granted ? 'Revoke HR access' : 'Grant HR access'}
          </Button>
        </div>
      ))}
      {(error || staff.error) && <p role="alert">{error || staff.error?.message}</p>}
    </details>
  );
}
