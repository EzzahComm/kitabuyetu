'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
export function EmployeeDocuments({ employeeId }: { employeeId: string }) {
  const url = '/api/admin/hr/employees/' + employeeId + '/documents';
  const [error, setError] = useState('');
  const docs = useQuery({
    queryKey: ['hr-documents', employeeId],
    queryFn: () => adminFetch<{ id: string; kind: string }[]>(url),
  });
  return (
    <section className="space-y-2 rounded-lg border p-4">
      <h2 className="font-medium">Private HR documents</h2>
      {docs.isLoading && <p>Loading documents…</p>}
      {docs.data?.length === 0 && <p>No documents on file.</p>}
      {docs.data?.map((d) => (
        <Button
          key={d.id}
          variant="outline"
          onClick={async () => {
            try {
              const doc = await adminFetch<{ url: string }>(url + '?document=' + d.id);
              window.location.assign(doc.url);
            } catch {
              setError('Download unavailable.');
            }
          }}
        >
          Download {d.kind}
        </Button>
      ))}
      {(error || docs.error) && <p role="alert">{error || docs.error?.message}</p>}
    </section>
  );
}
