'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, adminApi } from '@/lib/api/client';
import { rowsToCsv, csvFilename } from '@/lib/utils/csv';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Panel, kes, when, selectStyle } from './common';

type Row = Record<string, string | null> & {
  id: string;
  kind: string;
  amount: string;
  available_after: string;
  reserved_after: string;
  created_at: string;
};
const headers = [
  'id',
  'created_at',
  'kind',
  'amount',
  'tax',
  'available_after',
  'reserved_after',
  'channel',
  'category',
  'reference',
  'original',
  'actor',
  'receipt',
  'payment',
  'dispatch',
  'billing',
];
function download(items: Row[]) {
  const csv = rowsToCsv(
    headers,
    items.map((row) =>
      Object.fromEntries(
        headers.map((key) => {
          const value = row[key];
          return [key, value && /^[=+@-]/.test(value) ? "'" + value : value];
        }),
      ),
    ),
  );
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = csvFilename('communications-cents');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function Statement({ organization, scope }: { organization: boolean; scope: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const invalid = Boolean(from && to && from > to);
  const before = pages.at(-1);
  const search = new URLSearchParams();
  if (before) search.set('before', before);
  if (from) search.set('from', from);
  if (to) search.set('to', to);
  if (kind) search.set('kind', kind);
  const path = (organization ? '/organization' : '') + '/communications/statement?' + search;
  const { data, isLoading, error } = useQuery({
    queryKey: ['communications', scope, path],
    queryFn: () => (organization ? adminApi : api).get<{ items: Row[]; next: string | null }>(path),
    enabled: !invalid,
    retry: false,
  });
  const items = data?.items ?? [];
  return (
    <Panel title="Usage statement">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          Transaction type
          <select
            className={selectStyle}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPages([]);
            }}
          >
            <option value="">All transactions</option>
            {['credit', 'reserve', 'charge', 'release', 'refund', 'reverse', 'promotion'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          From
          <Input
            className="mt-1"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setPages([]);
            }}
          />
        </label>
        <label className="min-w-0">
          Through
          <Input
            className="mt-1"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setPages([]);
            }}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Dates include both days in Nairobi time.</span>
        {(kind || from || to) && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFrom('');
              setTo('');
              setKind('');
              setPages([]);
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
      {invalid ? (
        <p role="alert">Start date must be on or before the end date.</p>
      ) : isLoading ? (
        <p role="status">Loading statement…</p>
      ) : error ? (
        <p role="alert">{error.message}</p>
      ) : (
        !items.length && <p>{kind || from || to ? 'No transactions match these filters.' : 'No transactions yet.'}</p>
      )}
      <div className="max-h-80 overflow-auto">
        {items.map((r) => (
          <details key={r.id} className="border-b py-2">
            <summary className="cursor-pointer">
              {when(r.created_at, true)} · #{r.id} · {r.kind} · {kes(r.amount)}
            </summary>
            <p>
              Available {kes(r.available_after)} · Held {kes(r.reserved_after)}
            </p>
            <p>{[r.channel, r.category, r.payment, r.receipt, r.dispatch, r.billing].filter(Boolean).join(' · ')}</p>
            <p className="break-all">Reference {r.reference || r.original}</p>
            <p className="break-all">Actor {r.actor || 'System'}</p>
          </details>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!before} onClick={() => setPages(pages.slice(0, -1))}>
          Newer
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!data?.next}
          onClick={() => data?.next && setPages([...pages, data.next])}
        >
          Older
        </Button>
        <Button size="sm" disabled={!items.length} onClick={() => download(items)}>
          CSV · page in cents
        </Button>
      </div>
    </Panel>
  );
}
