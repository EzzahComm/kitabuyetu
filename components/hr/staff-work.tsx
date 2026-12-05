'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/utils';
import type { staffWork } from '@/lib/services/hr-staff-work';
export function StaffWork({ endpoint }: { endpoint: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ['staff-work', endpoint],
    queryFn: () => adminFetch<Awaited<ReturnType<typeof staffWork>>>(endpoint),
    retry: false,
  });
  const [problem, setProblem] = useState('');
  if (isLoading) return <p role="status">Loading your work…</p>;
  if (error || !data) return <p role="alert">{error?.message ?? 'Staff workspace unavailable.'}</p>;
  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-semibold">My staff work</h1>
      <section>
        <h2 className="font-semibold">Onboarding and access reviews</h2>
        {!data.tasks.length && <p>No assigned tasks.</p>}
        {data.tasks.map((t) => (
          <div key={t.id} className="border-b py-2">
            <strong>{t.title}</strong>
            <p>
              {t.employee} · {t.status.replaceAll('_', ' ')} {t.due_date && '· ' + formatDate(t.due_date)}{' '}
              {t.overdue && '· Overdue'}
            </p>
          </div>
        ))}
      </section>
      {data.candidates.length > 0 && (
        <section>
          <h2 className="font-semibold">Candidates for my vacancies</h2>
          {data.candidates.map((c) => (
            <p key={c.id}>
              {c.applicant_name} · {c.job_title} · {c.stage}
            </p>
          ))}
        </section>
      )}
      <section>
        <h2 className="font-semibold">My documents</h2>
        {!data.documents.length && <p>No shared documents.</p>}
        {data.documents.map((d) => (
          <Button
            key={d.id}
            variant="outline"
            onClick={async () => {
              try {
                const r = await adminFetch<{ url: string }>(endpoint + '?document=' + encodeURIComponent(d.id));
                window.location.assign(r.url);
              } catch {
                setProblem('The document could not be opened.');
              }
            }}
          >
            Download {d.kind}
          </Button>
        ))}
        {problem && <p role="alert">{problem}</p>}
      </section>
    </main>
  );
}
