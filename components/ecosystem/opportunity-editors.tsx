'use client';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useReviewMutation } from '@/hooks/use-opportunity-review';
import { deadlineFromEAT, type ReviewItem, type Source, type Notice } from '@/lib/opportunity-review';
import { getErrorMessage } from '@/lib/utils';

const selectStyle = 'mt-1.5 block h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const form = new FormData(e.currentTarget);
  return (name: string) => String(form.get(name) ?? '').trim();
}

export function SourceEditor({ source }: { source?: Source }) {
  const [open, setOpen] = useState(false);
  const save = useReviewMutation(() => setOpen(false));
  const label = source ? 'Edit source' : 'Add source';
  function submit(e: FormEvent<HTMLFormElement>) {
    const value = fields(e);
    save.mutate({
      current: source ? { id: source.id, version: source.version } : undefined,
      source: {
        name: value('name'),
        kind: value('kind') as Source['kind'],
        endpoint: value('endpoint') || null,
        notice_base: value('notice_base'),
        application_base: value('application_base'),
        permission_note: value('permission_note'),
        enabled: value('enabled') === 'on',
      },
    });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        save.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={source ? 'outline' : 'default'}>{label}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          Use the official website or the issuer’s specific path on a shared portal. Saving changes requires a new
          review of existing listings.
        </DialogDescription>
        <form onSubmit={submit} className="space-y-4">
          <Input name="name" label="Source name" required maxLength={120} defaultValue={source?.name} />
          <label className="block text-sm font-medium">
            Collection method
            <select name="kind" className={selectStyle} defaultValue={source?.kind}>
              <option value="manual">Manual</option>
              <option value="rss">RSS</option>
              <option value="api">API</option>
            </select>
          </label>
          <Input
            name="endpoint"
            type="url"
            label="Feed URL for RSS or API"
            placeholder="HTTPS URL without API keys"
            defaultValue={source?.endpoint ?? ''}
          />
          <Input
            name="notice_base"
            label="Official notice base URL"
            type="url"
            required
            placeholder="https://issuer.example/opportunities/"
            defaultValue={source?.notice_base}
          />
          <Input
            name="application_base"
            label="Approved application base URL"
            type="url"
            required
            placeholder="https://jobs.example/issuer/"
            defaultValue={source?.application_base}
          />
          <label className="block text-sm font-medium">
            Permission to use listings
            <Textarea
              className="mt-1.5"
              name="permission_note"
              maxLength={600}
              placeholder="Record permission, its scope and a reference to the terms."
              defaultValue={source?.permission_note}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input name="enabled" type="checkbox" defaultChecked={source?.enabled} /> Enable manual intake and review
          </label>
          {save.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(save.error)}
            </p>
          )}
          <Button type="submit" loading={save.isPending}>
            Save source
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function eastAfricaInput(time?: string | null) {
  return time ? new Date(Date.parse(time) + 3 * 3600000).toISOString().slice(0, 19) : '';
}

export function NoticeEditor({ sources, item }: { sources: Source[]; item?: ReviewItem }) {
  const [open, setOpen] = useState(false);
  const save = useReviewMutation(() => setOpen(false));
  const enabled = sources.filter((s) => s.enabled);
  const label = item ? 'Edit and recheck' : 'Add listing';
  function submit(e: FormEvent<HTMLFormElement>) {
    const value = fields(e);
    const time = value('closes_at');
    const notice: Notice = {
      kind: value('kind') as Notice['kind'],
      title: value('title'),
      issuer: value('issuer'),
      notice_url: value('notice_url'),
      application_url: value('application_url') || null,
      location: value('location'),
      audience: value('audience'),
      summary: value('summary'),
      kenya_evidence: value('kenya_evidence'),
      closes_at: deadlineFromEAT(time),
    };
    if (item) {
      save.mutate({
        action: 'revise',
        id: item.id,
        version: item.version,
        source_version: item.current_source_version,
        notice,
      });
    } else {
      const source = enabled.find((s) => s.id === value('source'));
      if (source)
        save.mutate({
          action: 'stage',
          source_id: source.id,
          source_version: source.version,
          external_id: value('external_id'),
          notice,
        });
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        save.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={!enabled.length} variant={item ? 'outline' : 'default'}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          {item ? 'Saving a revision clears any prior approval.' : 'Add the original reference and verified facts.'}{' '}
          Leave unknown details blank for follow-up.
        </DialogDescription>
        <form onSubmit={submit} className="space-y-4">
          {item ? (
            <p className="text-sm">
              {item.source_name} · {item.external_id}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Source
                <select required name="source" className={selectStyle} defaultValue="">
                  <option value="" disabled>
                    Select a source
                  </option>
                  {enabled.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <Input required label="Reference or feed ID" name="external_id" maxLength={180} />
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">
              Type
              <select name="kind" defaultValue={item?.kind} className={selectStyle}>
                <option value="grant">Grant</option>
                <option value="job">Job</option>
              </select>
            </label>
            <Input name="issuer" required maxLength={160} label="Funder or employer" defaultValue={item?.issuer} />
          </div>
          <Input name="title" required maxLength={200} label="Listing title" defaultValue={item?.title} />
          <Input name="notice_url" required type="url" label="Original notice URL" defaultValue={item?.notice_url} />
          <Input name="application_url" type="url" label="Application URL" defaultValue={item?.application_url ?? ''} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input name="location" maxLength={160} label="Location or county" defaultValue={item?.location} />
            <Input
              name="closes_at"
              type="datetime-local"
              step="1"
              label="Deadline in East Africa Time"
              defaultValue={eastAfricaInput(item?.closes_at)}
            />
          </div>
          <Input
            name="audience"
            maxLength={240}
            label="Who can apply"
            placeholder="Registered CBOs, individual applicants…"
            defaultValue={item?.audience}
          />
          <label className="block text-sm font-medium">
            Evidence that applicants in Kenya qualify
            <Textarea className="mt-1.5" name="kenya_evidence" maxLength={800} defaultValue={item?.kenya_evidence} />
          </label>
          <label className="block text-sm font-medium">
            Short original summary
            <Textarea className="mt-1.5" name="summary" maxLength={1500} defaultValue={item?.summary} />
          </label>
          {save.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(save.error)}
            </p>
          )}
          <Button type="submit" loading={save.isPending}>
            Save for review
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
