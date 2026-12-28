'use client';
import BrandedSiteWorkspace from './branded-site-workspace';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/context';
import { adminApi } from '@/lib/api/client';
import { websites, type Website, type WebsiteState, type Copy } from '@/lib/website-content';
import { Button } from '@/components/ui/button';

export function WebsiteEditor({ platform = false }: { platform?: boolean }) {
  const { user } = useAuth();
  const path = platform ? '/websites' : '/organization/website';
  const org = user && 'organizationId' in user ? user.organizationId : null;
  const query = useQuery({
    queryKey: ['website-editor', path, org, user?.id],
    queryFn: () => adminApi.get<WebsiteState[]>(path),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const [selected, pick] = useState('');
  const [message, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const rows = query.data ?? [];
  const row = rows.find((r) => r.hostname === selected) ?? rows[0];
  const site = (Object.keys(websites) as Website[]).find((key) => websites[key].hostname === row?.hostname);
  if (query.isLoading) return <p>Loading websites…</p>;
  if (!platform && org && query.isSuccess && rows.length === 0) return <BrandedSiteWorkspace key={org} />;
  if (!row || !site)
    return <p className="p-6">{query.error?.message ?? 'No public website is assigned to this account.'}</p>;
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-5">
      <h1 className="text-3xl font-semibold">Website editor</h1>
      {rows.length > 1 && (
        <label className="block">
          Website
          <select
            className="ml-3 rounded-md border bg-background p-2"
            disabled={busy}
            value={row.hostname}
            onChange={(e) => {
              if (dirty && !window.confirm('Discard unsaved changes?')) return;
              pick(e.target.value);
              report('');
              setDirty(false);
            }}
          >
            {rows.map((r) => (
              <option key={r.hostname}>{r.hostname}</option>
            ))}
          </select>
        </label>
      )}
      <div role="status">{message}</div>
      <Form
        key={row.hostname + row.revision}
        {...{ site, row, busy, setDirty }}
        submit={async (action, content) => {
          setBusy(true);
          report('');
          try {
            await adminApi.post(path, { site, revision: row.revision, action, content });
            setDirty(false);
            await query.refetch({ throwOnError: true });
            report(
              action === 'save'
                ? 'Draft saved. The live website is unchanged.'
                : 'Published. Allow up to a minute for visitors to see the update.',
            );
          } catch (err) {
            report(err instanceof Error ? err.message : 'Could not save. Please reload.');
          } finally {
            setBusy(false);
          }
        }}
      />
    </main>
  );
}
function Form({
  site,
  row,
  submit,
  busy,
  setDirty,
}: {
  site: Website;
  row: WebsiteState;
  submit: (action: string, content: Copy) => Promise<void>;
  busy: boolean;
  setDirty: (v: boolean) => void;
}) {
  const [copy, set] = useState(row.draft);
  const [preview, show] = useState(false);
  const { fields, colors, name, hostname } = websites[site];
  function change(key: string, value: string, fallback = '') {
    const next = { ...copy };
    if (value === fallback) delete next[key];
    else next[key] = value;
    set(next);
    setDirty(true);
  }
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">{name}</h2>
        <a className="underline" href={'https://' + hostname} target="_blank" rel="noreferrer">
          View live website ↗
        </a>
        <p className="text-sm text-muted-foreground">
          {row.publishedAt
            ? 'Last published ' + new Date(row.publishedAt).toLocaleString()
            : 'Using the original website content.'}
        </p>
      </div>
      <div className="sticky top-0 z-10 flex flex-wrap gap-2 border-y bg-background py-3">
        <Button variant="outline" onClick={() => show(!preview)}>
          {preview ? 'Edit text' : 'Preview text'}
        </Button>
        <Button disabled={busy} variant="outline" onClick={() => submit('save', copy)}>
          Save draft
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            if (window.confirm('Publish this content to ' + hostname + '?')) void submit('publish', copy);
          }}
        >
          Publish
        </Button>
        {row.hasPrevious && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Replace the draft and live content with the previous published version of ' + hostname + '?',
                )
              )
                void submit('restore', {});
            }}
          >
            Restore previous version
          </Button>
        )}
      </div>
      <fieldset disabled={busy} className="space-y-5">
        <legend className="font-medium">Accent colour</legend>
        <div className="flex flex-wrap gap-2">
          {colors.map((color, i) => (
            <button
              type="button"
              key={color}
              aria-label={color}
              aria-pressed={(copy.accent ?? colors[0]) === color}
              onClick={() => change('accent', color, colors[0])}
              className="h-9 w-12 rounded border aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2"
              style={{ backgroundColor: color }}
            >
              {i === 0 && <span className="sr-only">Default</span>}
            </button>
          ))}
        </div>
        {Object.entries({ notice: { label: 'Announcement (optional)', limit: 240, value: '' }, ...fields }).map(
          ([key, { label, limit, value }]) => {
            const current = copy[key] ?? value;
            return preview ? (
              <div key={key} className="break-words border-l-4 pl-4" style={{ borderColor: copy.accent ?? colors[0] }}>
                <small>{label}</small>
                <p className={limit <= 100 ? 'text-xl font-semibold' : ''}>{current || 'Hidden'}</p>
              </div>
            ) : (
              <div key={key}>
                <label className="block font-medium">
                  {label}
                  <textarea
                    className="mt-1 block w-full rounded-md border bg-background p-3 font-normal"
                    rows={limit <= 100 ? 2 : 4}
                    value={current}
                    maxLength={limit}
                    onChange={(e) => change(key, e.target.value, value)}
                  />
                </label>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <button className="underline" onClick={() => change(key, value, value)}>
                    Use original
                  </button>
                  <span>
                    {current.length} / {limit}
                  </span>
                </div>
              </div>
            );
          },
        )}
      </fieldset>
    </div>
  );
}
