'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/context';
import { PageHeader } from '@/components/shared/page-header';
import { Panel, selectStyle, when } from '@/components/communications/common';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import catalog from '@/docs/messaging/whatsapp-templates.json';

type Draft = { name: string; language: string; category: string; body: string; examples: string[] };
type Review = {
  account: string;
  draft: Draft;
  status: string;
  provider_id: string | null;
  provider_category: string | null;
  checked_at: string | null;
};
const path = '/whatsapp-templates';
const empty: Draft = { name: '', language: 'en', category: 'UTILITY', body: '', examples: [] };
const starter = catalog.map((t) => ({
  name: t.name,
  language: t.language,
  category: t.category,
  body: t.components[0].text,
  examples: 'example' in t.components[0] ? t.components[0].example.body_text[0] : [],
}));

export default function Page() {
  const { user } = useAuth();
  if (user?.platformRole !== 'super_admin')
    return <PageHeader title="WhatsApp Template Centre" description="Super Admin access is required." />;
  return <Centre key={user.id} userId={user.id} />;
}
function Centre({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: ['whatsapp-template-centre', userId],
    queryFn: () => adminApi.get<{ accounts: { id: string; label: string }[]; rows: Review[] }>(path),
    retry: false,
  });
  const [chosen, setChosen] = useState(''),
    [draft, setDraft] = useState(empty),
    [filter, setFilter] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const account = chosen || query.data?.accounts[0]?.id || '';
  const rows = query.data?.rows.filter((r) => r.account === account) ?? [];
  const current = rows.find((r) => r.draft.name === draft.name && r.draft.language === draft.language);
  const locked = !!current && current.status !== 'DRAFT';
  const matches = (d: Draft) => (d.name + ' ' + d.language + ' ' + d.body).toLowerCase().includes(filter.toLowerCase());
  const change = (values: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...values }));
  async function run(action: string) {
    setBusy(true);
    setNotice('');
    try {
      const result = await adminApi.post<{ status: string }>(path, { account, action, draft });
      await query.refetch();
      setNotice(
        result.status === 'SUBMISSION_UNKNOWN'
          ? 'Meta did not confirm submission. Refresh status and check WhatsApp Manager before creating another version.'
          : result.status,
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="WhatsApp Template Centre"
        description="Prepare English and Kiswahili templates and track Meta review for each business account."
      />
      {query.isLoading && <p role="status">Loading accounts and reviews…</p>}
      {query.error && <p role="alert">{query.error.message}</p>}
      <label className="block">
        WhatsApp Business account{' '}
        <select
          className={selectStyle}
          value={account}
          disabled={busy}
          onChange={(e) => {
            setChosen(e.target.value);
            setDraft(empty);
            setNotice('');
          }}
        >
          {!account && <option value="">No connected accounts</option>}
          {query.data?.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label} · {a.id}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Template catalog">
          <label>
            Search templates
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          <div className="max-h-[42rem] space-y-4 overflow-y-auto">
            {rows
              .filter((r) => matches(r.draft))
              .map((r) => (
                <div key={r.draft.name + r.draft.language} className="border-b pb-2">
                  <Button variant="link" disabled={busy} onClick={() => setDraft(r.draft)}>
                    {r.draft.name} · {r.draft.language}
                  </Button>
                  <p className="text-sm">
                    {r.status}
                    {r.provider_category ? ' · ' + r.provider_category : ''}
                    {r.checked_at ? ' · ' + when(r.checked_at, true) : ''}
                  </p>
                </div>
              ))}
            {starter
              .filter(matches)
              .filter((t) => !rows.some((r) => r.draft.name === t.name && r.draft.language === t.language))
              .map((t) => (
                <Button
                  className="block"
                  key={t.name + t.language}
                  variant="link"
                  disabled={busy}
                  onClick={() => setDraft(t)}
                >
                  {t.name} · {t.language}
                </Button>
              ))}
          </div>
        </Panel>
        <Panel title="Template editor">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDraft(empty);
              setNotice('');
            }}
          >
            New template
          </Button>
          <fieldset disabled={busy || locked} className="space-y-3">
            <label className="block">
              Template name
              <Input value={draft.name} onChange={(e) => change({ name: e.target.value })} />
            </label>
            <label>
              Language{' '}
              <select
                className={selectStyle}
                value={draft.language}
                onChange={(e) => change({ language: e.target.value })}
              >
                <option value="en">English</option>
                <option value="sw">Kiswahili</option>
              </select>
            </label>
            <label>
              Proposed category{' '}
              <select
                className={selectStyle}
                value={draft.category}
                onChange={(e) => change({ category: e.target.value })}
              >
                <option value="UTILITY">Utility</option>
                <option value="MARKETING">Marketing</option>
                <option value="AUTHENTICATION">Authentication</option>
              </select>
            </label>
            <label className="block">
              Message body
              <Textarea maxLength={1024} value={draft.body} onChange={(e) => change({ body: e.target.value })} />
            </label>
            <label className="block">
              Example values, one per line
              <Textarea
                value={draft.examples.join('\n')}
                onChange={(e) => change({ examples: e.target.value ? e.target.value.split('\n') : [] })}
              />
            </label>
          </fieldset>
          {draft.category === 'AUTHENTICATION' && (
            <p>Meta supplies the final authentication wording and copy-code button. The text below is illustrative.</p>
          )}
          <div className="rounded-md bg-muted p-4">
            <strong>Preview</strong>
            <p className="whitespace-pre-wrap">
              {draft.body.replace(/{{(\d+)}}/g, (match, n) => draft.examples[Number(n) - 1] || match) ||
                'Enter a message to preview it.'}
            </p>
          </div>
          {current?.provider_id && <p>Meta template ID {current.provider_id}</p>}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy || !account || !draft.name || locked}
              onClick={() => void run('save')}
            >
              Save draft
            </Button>
            <Button disabled={busy || !account || !draft.name || locked} onClick={() => void run('submit')}>
              Submit to Meta
            </Button>
            <Button variant="outline" disabled={busy || !current} onClick={() => void run('sync')}>
              Refresh Meta status
            </Button>
            {locked && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  change({
                    name:
                      draft.name.replace(/_v(\d+)$/, (_, n) => '_v' + (Number(n) + 1)) === draft.name
                        ? draft.name + '_v2'
                        : draft.name.replace(/_v(\d+)$/, (_, n) => '_v' + (Number(n) + 1)),
                  })
                }
              >
                Create revision
              </Button>
            )}
          </div>
          <p role="status">{notice}</p>
        </Panel>
      </div>
    </div>
  );
}
