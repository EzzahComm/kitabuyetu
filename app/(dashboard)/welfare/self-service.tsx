'use client';
import { useWords } from './language';
import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { formatKES, getErrorMessage } from '@/lib/utils';
import type { WelfareRequestRow } from '@/hooks/use-welfare';
import type { Scheme } from '@/lib/welfare/schemes';

export function VerifyCard({ group, user }: { group: string; user: string }) {
  const tr = useWords();
  const [token, setToken] = useState('');
  useEffect(() => {
    const read = () => setToken(new URLSearchParams(location.hash.slice(1)).get('card') ?? '');
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const check = useQuery({
    queryKey: ['welfare', 'verify', group, user, token],
    enabled: !!token,
    gcTime: 0,
    retry: false,
    queryFn: () => api.get<{ name: string; code: string }>('/welfare/card?token=' + encodeURIComponent(token)),
  });
  if (!token) return null;
  return (
    <section className="rounded-xl border p-4" role="status">
      <strong>{tr('Membership verification')}</strong>
      <p>
        {check.isFetching
          ? tr('Checking active membership…')
          : check.isError
            ? tr('Unable to verify an active membership in this group.')
            : check.data && `${tr('Active')} · ${check.data.name} · ${check.data.code ?? ''}`}
      </p>
      <Button variant="outline" onClick={() => void check.refetch()}>
        {tr('Check again')}
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          location.hash = '';
          setToken('');
        }}
      >
        {tr('Dismiss')}
      </Button>
    </section>
  );
}

export function Policy({ scheme, manage, scope }: { scheme: Scheme; manage: boolean; scope: string }) {
  const tr = useWords();
  const [edit, setEdit] = useState(false);
  const [history, setHistory] = useState(false);
  const cache = useQueryClient();
  const past = useQuery({
    queryKey: ['welfare', 'policy', scope, scheme.id],
    enabled: history,
    queryFn: () =>
      api.get<{ version: number; constitution: string; replaced_at: string }[]>('/welfare/policy?scheme=' + scheme.id),
  });
  const publish = useMutation({
    mutationFn: (text: string) =>
      api.post('/welfare/policy', { scheme: scheme.id, version: scheme.policy_version, text }),
    onSuccess: () => {
      setEdit(false);
      return cache.invalidateQueries({ queryKey: ['welfare'] });
    },
  });
  return (
    <div className="space-y-2">
      <p>
        {tr('Constitution · version')} {scheme.policy_version}
      </p>
      {manage && (
        <Button variant="outline" onClick={() => setEdit(!edit)}>
          {edit ? tr('Cancel edit') : tr('Edit constitution')}
        </Button>
      )}
      {edit && manage && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            publish.mutate(String(new FormData(e.currentTarget).get('text')));
          }}
        >
          <textarea
            className="w-full rounded border bg-background p-2"
            name="text"
            aria-label={tr('Revised constitution')}
            required
            maxLength={4000}
            rows={6}
            defaultValue={scheme.constitution}
          />
          <p>
            {tr(
              'Publishing updates the written rules for all members. Contribution amounts and approval settings stay unchanged.',
            )}
          </p>
          <Button disabled={publish.isPending}>{tr('Publish revision')}</Button>
          {publish.isError && <p role="alert">{getErrorMessage(publish.error)}</p>}
        </form>
      )}
      <Button variant="ghost" onClick={() => setHistory(!history)}>
        {history ? tr('Hide revisions') : tr('Previous versions')}
      </Button>
      {history &&
        (past.isError ? (
          <p role="alert">{tr('Could not load revisions.')}</p>
        ) : !past.data ? (
          tr('Loading…')
        ) : past.data.length ? (
          past.data.map((v) => (
            <details key={v.version}>
              <summary>
                {tr('Version')} {v.version} {tr('· replaced')} {new Date(v.replaced_at).toLocaleDateString('en-KE')}
              </summary>
              <p className="whitespace-pre-wrap wrap-anywhere">{v.constitution || tr('No written policy')}</p>
            </details>
          ))
        ) : (
          tr('No earlier versions.')
        ))}
    </div>
  );
}

export function Claim({ row, owner, scope }: { row: WelfareRequestRow; owner: boolean; scope: string }) {
  const tr = useWords();
  const [open, setOpen] = useState(false);
  const docs = useQuery({
    queryKey: ['welfare', 'documents', scope, row.id],
    enabled: open,
    gcTime: 0,
    queryFn: () => api.get<{ id: string; created_at: string }[]>('/welfare/documents?claim=' + row.id),
  });
  const upload = useMutation({
    mutationFn: (data: FormData) => api.upload('/welfare/documents', data),
    onSuccess: () => {
      void docs.refetch();
    },
  });
  const view = useMutation({
    mutationFn: (id: string) => api.openBlob('/welfare/documents?claim=' + row.id + '&document=' + id),
  });
  const events = [
    [tr('Submitted'), row.created_at],
    [tr('Reviewed'), row.reviewed_at],
    [tr('Approved'), row.approved_at],
    [tr('Declined'), row.rejected_at],
    [tr('Paid out'), row.disbursed_at],
  ];
  return (
    <>
      <Button size="sm" variant="link" onClick={() => setOpen(true)}>
        {tr('Track claim')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto wrap-anywhere">
          <DialogTitle>{row.title}</DialogTitle>
          <p className="capitalize">
            {tr(row.status.replaceAll('_', ' '))} · {formatKES(row.amount_requested)} {tr('requested')}
          </p>
          <p>{row.description}</p>
          <ol>
            {events.map(
              ([label, date]) =>
                date && (
                  <li className="border-l-2 py-1 pl-3" key={label}>
                    {label} · {new Date(date).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT
                  </li>
                ),
            )}
          </ol>
          {row.amount_approved && (
            <p>
              {tr('Approved')} {formatKES(row.amount_approved)}
            </p>
          )}
          {row.rejection_reason && (
            <p>
              {tr('Reason ·')} {row.rejection_reason}
            </p>
          )}
          {row.payout_status && (
            <p>
              {tr('Payout ·')} {tr(row.payout_status.replaceAll('_', ' '))}
            </p>
          )}
          <strong>{tr('Supporting documents')}</strong>
          {docs.isError ? (
            <Button onClick={() => void docs.refetch()}>{tr('Retry documents')}</Button>
          ) : !docs.data ? (
            tr('Loading…')
          ) : docs.data.length ? (
            docs.data.map((d, i) => (
              <Button key={d.id} variant="outline" onClick={() => view.mutate(d.id)}>
                {tr('View image')} {i + 1} · {new Date(d.created_at).toLocaleDateString('en-KE')}
              </Button>
            ))
          ) : (
            tr('No documents attached.')
          )}
          {view.isError && <p role="alert">{getErrorMessage(view.error)}</p>}
          {owner && ['pending', 'under_review'].includes(row.status) && docs.data && docs.data.length < 3 && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                data.set('claim', row.id);
                upload.mutate(data, { onSuccess: () => form.reset() });
              }}
            >
              <label>
                {tr('Attach a JPEG or PNG up to 2 MB. Only include information needed by welfare managers.')}
                <input className="block max-w-full" type="file" name="file" required accept="image/jpeg,image/png" />
              </label>
              <Button disabled={upload.isPending}>{tr('Attach document')}</Button>
              {upload.isError && <p role="alert">{getErrorMessage(upload.error)}</p>}
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
