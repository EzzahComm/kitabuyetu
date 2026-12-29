'use client';
import { RotaryPanel } from '@/components/club/rotary-panel';
import { ClubDirectory } from '@/components/club/directory';
import { shiftSummary } from '@/components/club/shift-summary';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/shared/page-header';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import type { ClubData } from '@/lib/services/club-service';

const path = '/meetings/club';
const selectStyle = 'rounded-md border bg-background p-2 max-w-full';
export default function ClubPage() {
  const { user } = useAuth();
  const groupId = isTenantUser(user) ? user.groupId : undefined;
  const template = useWorkspaceTemplate();
  const manage = useHasPermission('meetings.manage');
  return (
    <div className="space-y-5">
      <Link className="text-sm underline" href="/meetings">
        ← Meetings
      </Link>
      <PageHeader title="Club members & service" description="Manage club roles and record service time." />
      {groupId && manage && template?.templateId === 'rotary-club@1' ? (
        <Club key={groupId} groupId={groupId} />
      ) : (
        <p>Available to meeting managers in the Rotary pilot.</p>
      )}
    </div>
  );
}

function Club({ groupId }: { groupId: string }) {
  const manageMembers = useHasPermission('members.manage');
  const [shift, setShift] = useState(false);
  const [archived, setArchived] = useState(false);
  const query = useQuery({ queryKey: ['club-service', groupId], queryFn: () => api.get<ClubData>(path), retry: false });
  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post(path, body),
    onSettled: async () => {
      await query.refetch();
    },
  });
  if (query.isError) return <p role="alert">{getErrorMessage(query.error)}</p>;
  if (!query.data) return <p>Loading rosters…</p>;
  const { members, rosters, assignments } = query.data;
  const visible = rosters.filter((r) => r.archived === archived && r.kind === (shift ? 'shift' : 'committee'));
  const people = new Map(members.map((m) => [m.id, m]));
  const save = change.mutate;
  return (
    <fieldset disabled={change.isPending} className="min-w-0 space-y-4 text-sm">
      <ClubDirectory data={query.data} />
      {manageMembers && <RotaryPanel groupId={groupId} members={members} />}
      <div className="flex flex-wrap items-center gap-2">
        {['Committees', 'Volunteer shifts'].map((label, i) => (
          <Button
            key={label}
            variant={shift === Boolean(i) ? 'default' : 'outline'}
            aria-pressed={shift === Boolean(i)}
            onClick={() => setShift(Boolean(i))}
          >
            {label}
          </Button>
        ))}
        <label className="ml-auto">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archive
        </label>
      </div>
      {!archived && (
        <form
          key={String(shift)}
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fields = new FormData(form);
            const title = fields.get('title');
            save(
              shift
                ? {
                    action: 'shift',
                    title,
                    startsAt: new Date(String(fields.get('start'))).toISOString(),
                    capacity: Number(fields.get('capacity')),
                  }
                : { action: 'committee', title },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className="min-w-0 flex-1 basis-48">
            {shift ? 'Activity' : 'Committee name'}
            <Input name="title" required maxLength={100} />
          </label>
          {shift && (
            <>
              <label className="min-w-0">
                Start (local time)
                <Input type="datetime-local" name="start" required />
              </label>
              <label>
                Places
                <Input className="w-24" name="capacity" type="number" min={1} max={10000} required />
              </label>
            </>
          )}
          <Button type="submit">Create {shift ? 'shift' : 'committee'}</Button>
        </form>
      )}
      {change.isError && (
        <p role="alert" className="sticky top-2 z-10 rounded border bg-background p-3 text-destructive">
          {getErrorMessage(change.error)}
        </p>
      )}
      {!visible.length && (
        <p className="text-muted-foreground">
          No {archived ? 'archived ' : ''}
          {shift ? 'shifts' : 'committees'} yet.
        </p>
      )}
      {visible.map((r) => {
        const rows = assignments.filter((a) => a.roster_id === r.id);
        const rosterId = r.id;
        const { minutes, absent, pending, served } = shiftSummary(rows);
        const available = members.filter((m) => !rows.some((a) => a.member_id === m.id));
        return (
          <Card key={r.id} className="space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="break-words text-lg font-semibold">{r.title}</h2>
                <p>
                  {r.starts_at
                    ? new Date(r.starts_at).toLocaleString() +
                      ' · ' +
                      rows.length +
                      '/' +
                      r.capacity +
                      ' assigned · ' +
                      Math.floor(minutes / 60) +
                      'h ' +
                      (minutes % 60) +
                      'm served'
                    : rows.length + ' assigned'}
                </p>
                {shift && rows.length > 0 && (
                  <p aria-live="polite">
                    {served} served · {absent} absent · {pending} unrecorded
                  </p>
                )}
              </div>
              {!archived && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const warning =
                      shift && pending > 0
                        ? `Service is unrecorded for ${pending} of ${rows.length} volunteers. Cancel to finish recording minutes or mark absences.\n\n`
                        : '';
                    if (window.confirm(warning + 'Archive this roster permanently? Its records will become read-only.'))
                      save({ action: 'archive', rosterId });
                  }}
                >
                  Archive
                </Button>
              )}
            </div>
            {!archived && available.length > 0 && (!shift || rows.length < Number(r.capacity)) && (
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  save({
                    action: 'assign',
                    rosterId,
                    memberId: data.get('person'),
                    position: shift ? 'volunteer' : data.get('position'),
                  });
                }}
              >
                <select className={selectStyle} aria-label="Member" name="person" defaultValue="" required>
                  <option value="">Choose member</option>
                  {available.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                {!shift && (
                  <select className={selectStyle} name="position" aria-label="Committee role">
                    <option value="member">Member</option>
                    <option value="chair">Chair</option>
                    <option value="secretary">Secretary</option>
                  </select>
                )}
                <Button type="submit">Assign</Button>
              </form>
            )}
            {rows.length > 0 && (
              <p className="text-muted-foreground">
                {shift
                  ? archived
                    ? 'Archived records are read-only.'
                    : 'Enter minutes served, 0 for absent, or clear to reset.'
                  : 'Club attendance over 90 days includes present and late marks at completed meetings.'}
              </p>
            )}
            {rows.map((a) => {
              const memberId = a.member_id;
              const member = people.get(memberId);
              return (
                <div key={memberId} className="flex flex-wrap items-center gap-3 border-t pt-3">
                  <div className="mr-auto">
                    <strong>{member?.name ?? 'Inactive member'}</strong>
                    <p>
                      {shift
                        ? a.minutes === null
                          ? archived
                            ? 'Unrecorded'
                            : 'Pending'
                          : a.minutes === 0
                            ? 'Absent'
                            : a.minutes + ' min served'
                        : a.position +
                          (member
                            ? ' · ' + member.attended + ' of ' + member.marked + ' recorded meetings attended'
                            : '')}
                    </p>
                  </div>
                  {!archived && shift && r.starts_at && Date.parse(r.starts_at) <= Date.now() && (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const value = new FormData(e.currentTarget).get('minutes');
                        save({ action: 'record', rosterId, memberId, minutes: value === '' ? null : Number(value) });
                      }}
                    >
                      <Input
                        key={String(a.minutes)}
                        aria-label={'Minutes for ' + member?.name}
                        className="w-24"
                        type="number"
                        placeholder="Min"
                        name="minutes"
                        min={0}
                        max={1440}
                        defaultValue={a.minutes ?? ''}
                      />
                      <Button type="submit">Save</Button>
                    </form>
                  )}
                  {!archived && a.minutes === null && (
                    <Button variant="outline" onClick={() => save({ action: 'remove', rosterId, memberId })}>
                      Remove
                    </Button>
                  )}
                </div>
              );
            })}
          </Card>
        );
      })}
    </fieldset>
  );
}
