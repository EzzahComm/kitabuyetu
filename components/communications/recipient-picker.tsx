'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/lib/api/client';
import { changeRecipients, recipientLimit, type Recipient, type RecipientPage } from '@/lib/communications/recipients';

export function RecipientPicker({
  scope,
  selected,
  onSelect,
}: {
  scope: string;
  selected: string[];
  onSelect: (ids: string[]) => void;
}) {
  const [filter, setFilter] = useState('');
  const [pages, setPages] = useState<Recipient[]>([]);
  const search = useDebouncedValue(filter.trim());
  const waiting = search !== filter.trim();
  const after = pages.at(-1) ?? null;
  const query = useQuery({
    queryKey: ['communications', scope, 'recipients', search, after],
    queryFn: () => api.post<RecipientPage>('/communications/recipients', { search, after }),
    enabled: !waiting,
    gcTime: 0,
    retry: false,
  });
  const data = waiting || query.isError || query.isPlaceholderData ? undefined : query.data;
  const rows = data?.items ?? [];
  const ids = rows.map((m) => m.id);
  const chosen = new Set(selected);
  const remaining = recipientLimit - chosen.size;
  const additions = ids.filter((id) => !chosen.has(id)).length;
  const next = data?.next;
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span aria-live="polite">
          {chosen.size.toLocaleString('en-KE')} of {recipientLimit.toLocaleString('en-KE')} recipients selected
        </span>
        <Button type="button" variant="outline" size="sm" disabled={!chosen.size} onClick={() => onSelect([])}>
          Clear selection
        </Button>
      </div>
      <Input
        type="search"
        aria-label="Find a member"
        placeholder="Find a member"
        maxLength={120}
        value={filter}
        onChange={(e) => {
          e.stopPropagation();
          setFilter(e.target.value);
          setPages([]);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault();
        }}
      />
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={!!ids.length && !additions}
          disabled={!ids.length || additions > remaining}
          onChange={(e) => onSelect(changeRecipients(selected, ids, e.target.checked))}
        />
        Select all {ids.length} on this page
      </label>
      {additions > remaining && (
        <p role="status" className="text-sm text-muted-foreground">
          {remaining
            ? 'Choose individual members to stay within the campaign limit.'
            : 'Remove a recipient before adding another.'}
        </p>
      )}
      <div key={JSON.stringify([search, after])} className="max-h-56 overflow-auto rounded-lg border p-3">
        {waiting || query.isLoading ? (
          <p role="status">Loading members…</p>
        ) : query.isError ? (
          <div role="alert">
            Could not load members.{' '}
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          !rows.length && <p role="status">No matching members.</p>
        )}
        {rows.map((m) => (
          <label key={m.id} className="flex items-center gap-2 py-2">
            <input
              type="checkbox"
              checked={chosen.has(m.id)}
              disabled={!chosen.has(m.id) && remaining <= 0}
              onChange={(e) => onSelect(changeRecipients(selected, [m.id], e.target.checked))}
            />
            {m.name}
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!pages.length}
          onClick={() => setPages(pages.slice(0, -1))}
        >
          Previous
        </Button>
        <span>Page {pages.length + 1}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!next}
          onClick={() => next && setPages([...pages, next])}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
