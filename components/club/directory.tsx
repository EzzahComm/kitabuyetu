'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { workspaceRoleLabel } from '@/lib/groups/workspace-templates';
import type { ClubData } from '@/lib/services/club-service';

export function directoryRows({ members, rosters, assignments }: ClubData) {
  const committees = new Map(rosters.filter((r) => r.kind === 'committee' && !r.archived).map((r) => [r.id, r.title]));
  const positions = new Map<string, string[]>();
  for (const a of assignments) {
    const title = committees.get(a.roster_id);
    if (!title) continue;
    const list = positions.get(a.member_id) ?? [];
    list.push(title + ' · ' + a.position);
    positions.set(a.member_id, list);
  }
  return members.map((m) => ({
    ...m,
    label: workspaceRoleLabel('rotary-club@1', m.role),
    officer: ['chairperson', 'secretary', 'treasurer'].includes(m.role),
    committees: positions.get(m.id) ?? [],
  }));
}

export function ClubDirectory({ data }: { data: ClubData }) {
  const [search, setSearch] = useState('');
  const [officersOnly, setOfficersOnly] = useState(false);
  const rows = directoryRows(data);
  const term = search.trim().toLowerCase();
  const visible = rows.filter(
    (m) =>
      (!officersOnly || m.officer) &&
      [m.name, m.label, ...m.committees].some((value) => value.toLowerCase().includes(term)),
  );
  return (
    <Card className="p-4">
      <details>
        <summary className="cursor-pointer font-semibold">
          Leadership &amp; membership · {rows.length} active members · {rows.filter((m) => m.officer).length} workspace
          officers
        </summary>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Input
            className="max-w-sm"
            type="search"
            aria-label="Search members by name, role or committee"
            placeholder="Name, role or committee"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label>
            <input type="checkbox" checked={officersOnly} onChange={(e) => setOfficersOnly(e.target.checked)} />{' '}
            Workspace officers only
          </label>
          <Link href="/members" className="ml-auto underline">
            Open members
          </Link>
        </div>
        <p role="status" className="my-3 text-muted-foreground">
          {visible.length ? 'Showing ' + visible.length + ' of ' + rows.length : 'No matching members'}
        </p>
        <ul className="max-h-96 divide-y overflow-auto">
          {visible.map((m) => (
            <li key={m.id} className="grid gap-1 py-3 sm:grid-cols-3">
              <div>
                <Link className="font-semibold underline" href={'/members/' + m.id}>
                  {m.name}
                </Link>
                <p className="capitalize">{m.label}</p>
              </div>
              <div>{m.committees.length ? m.committees.map((c, i) => <p key={i}>{c}</p>) : 'No active committee'}</div>
              <p>
                {m.marked ? m.attended + ' of ' + m.marked + ' recorded meetings attended' : 'No attendance recorded'} ·
                Last 90 days
              </p>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
