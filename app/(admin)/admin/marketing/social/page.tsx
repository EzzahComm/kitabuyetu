'use client';
import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { adminFetch } from '@/hooks/use-admin';
import { MarketingNav } from '@/components/admin/marketing-nav';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
type Draft = {
  id: string;
  channel: string;
  state: string;
  version: number;
  copy: string;
  resource: string;
  media: string | null;
};
const path = '/api/admin/social';
function ReviewCard({ draft: d, handoff, refresh }: { draft: Draft; handoff: boolean; refresh: () => void }) {
  const [copy, setCopy] = useState(d.copy);
  const [media, setMedia] = useState(d.media ?? '');
  const changed = copy !== d.copy || media !== (d.media ?? '');
  const mutation = useMutation({
    mutationFn: (action: string) =>
      adminFetch<{ csv: string | null }>(path, {
        method: 'POST',
        json: { action, id: d.id, version: d.version, ...(action === 'edit' ? { copy, media: media || null } : {}) },
      }),
    onSuccess: ({ csv }) => {
      if (csv) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = d.channel + '-' + d.id + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      }
      refresh();
    },
  });
  const editable = d.state === 'review';
  return (
    <article className="space-y-3 rounded-xl border p-5">
      <h2 className="font-semibold capitalize">
        {d.channel} · v{d.version} · {d.state}
      </h2>
      <p className="break-all text-xs text-muted-foreground">{d.id}</p>
      <a className="block break-all text-sm underline" href={d.resource} target="_blank" rel="noreferrer">
        Read source article
      </a>
      <Textarea
        aria-label="Caption"
        rows={6}
        maxLength={1800}
        value={copy}
        readOnly={!editable}
        onChange={(e) => setCopy(e.target.value)}
      />
      <Input
        aria-label="Sanity media URL"
        placeholder="Sanity CDN media URL"
        value={media}
        readOnly={!editable}
        onChange={(e) => setMedia(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        {editable ? (
          <>
            <Button disabled={!changed || mutation.isPending} onClick={() => mutation.mutate('edit')}>
              Save new version
            </Button>
            <Button disabled={changed || mutation.isPending} onClick={() => mutation.mutate('approve')}>
              Approve v{d.version}
            </Button>
            <Button
              variant="outline"
              disabled={changed || mutation.isPending}
              onClick={() => mutation.mutate('reject')}
            >
              Reject
            </Button>
          </>
        ) : d.state === 'approved' ? (
          <>
            <Button disabled={mutation.isPending} onClick={() => mutation.mutate('export')}>
              Export CSV
            </Button>
            {handoff && (
              <Button
                disabled={mutation.isPending}
                onClick={() => {
                  if (window.confirm('Send this approved version to Zapier for publishing?'))
                    mutation.mutate('handoff');
                }}
              >
                Send to Zapier
              </Button>
            )}
          </>
        ) : (
          <p>Delivery pending. Check the job queue before retrying.</p>
        )}
      </div>
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
    </article>
  );
}
export default function Social() {
  const q = useQuery({
    queryKey: ['admin', 'social'],
    queryFn: () => adminFetch<{ rows: Draft[]; handoff: boolean }>(path),
    retry: false,
  });
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-5">
      <MarketingNav active="social" />
      <h1 className="text-2xl font-semibold">Social review</h1>
      <p>
        Edits require a different reviewer. Instagram requires media and YouTube requires an MP4. Approval unlocks a
        single export or handoff.
      </p>
      {q.isLoading && <p>Loading drafts…</p>}
      {q.error && <p role="alert">{q.error.message}</p>}
      {q.data?.rows.length === 0 && <p>No pending drafts.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {q.data?.rows.map((d) => (
          <ReviewCard key={d.id + d.state} draft={d} handoff={!!q.data?.handoff} refresh={() => void q.refetch()} />
        ))}
      </div>
    </main>
  );
}
