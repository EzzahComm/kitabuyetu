'use client';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { offices, rotaryYear, clubDate, type RotaryRecords } from '@/lib/groups/rotary';
import type { ClubData } from '@/lib/services/club-service';

const path = '/meetings/club/records';
const select = 'block w-full min-w-0 rounded-md border bg-background p-2';
export function RotaryPanel({ groupId, members }: { groupId: string; members: ClubData['members'] }) {
  const current = rotaryYear();
  const [year, setYear] = useState(current);
  const [member, setMember] = useState('');
  const records = useQuery({
    queryKey: ['rotary-records', groupId],
    queryFn: () => api.get<RotaryRecords>(path),
    retry: false,
  });
  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post(path, body),
    onSuccess: async () => {
      await records.refetch();
    },
  });
  if (records.isError) return <p role="alert">{getErrorMessage(records.error)}</p>;
  if (!records.data) return <p>Loading Rotary records…</p>;
  const { terms, profiles } = records.data;
  const profile = profiles.find((p) => p.member_id === member);
  const options = members.map((m) => (
    <option key={m.id} value={m.id}>
      {m.name}
    </option>
  ));
  const years = Array.from(new Set([current + 1, current, current - 1, year, ...terms.map((t) => t.start_year)])).sort(
    (a, b) => b - a,
  );
  return (
    <Card className="p-4">
      <fieldset disabled={change.isPending} className="min-w-0 space-y-4" onChange={() => change.reset()}>
        <details>
          <summary className="cursor-pointer font-semibold">Rotary member profiles</summary>
          <label className="mt-3 block">
            Member
            <select className={select} value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">Select a member</option>
              {options}
            </select>
          </label>
          {member && (
            <form
              key={member + '-' + profile?.revision}
              className="mt-3 grid items-end gap-3 md:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                change.mutate({
                  action: 'profile',
                  memberId: member,
                  revision: profile?.revision ?? 0,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <label>
                Classification
                <Input name="classification" maxLength={100} defaultValue={profile?.classification ?? ''} />
              </label>
              <label>
                Induction date
                <Input
                  type="date"
                  min="1905-01-01"
                  max={clubDate()}
                  name="inductionDate"
                  defaultValue={profile?.induction_date ?? ''}
                />
              </label>
              <label>
                Rotary membership number
                <Input
                  name="rotaryNumber"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={20}
                  defaultValue={profile?.rotary_number ?? ''}
                />
              </label>
              <Button type="submit">Save profile</Button>
            </form>
          )}
        </details>
        <details className="border-t pt-4">
          <summary className="cursor-pointer font-semibold">Annual leadership terms</summary>
          <p className="my-3 text-muted-foreground">
            Appointments run from 1 July to 30 June. Workspace permissions stay unchanged.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={year <= 1905}
              onClick={() => {
                change.reset();
                setYear(year - 1);
              }}
            >
              Previous
            </Button>
            <label>
              Rotary year
              <select className={select} value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}–{y + 1}
                    {y === current ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={year >= 9998}
              onClick={() => {
                change.reset();
                setYear(year + 1);
              }}
            >
              Next
            </Button>
          </div>
          <div className="mt-3 divide-y">
            {offices.map((office) => {
              const term = terms.find((t) => t.start_year === year && t.office === office);
              const previous = term?.member_id ?? null;
              return (
                <form
                  key={year + office + previous}
                  className="flex items-end gap-3 py-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const memberId = new FormData(e.currentTarget).get('memberId') || null;
                    if (memberId === previous) return;
                    if (
                      term &&
                      !window.confirm(
                        'Replace or remove ' + term.name + ' as ' + office + ' for ' + year + '–' + (year + 1) + '?',
                      )
                    )
                      return;
                    change.mutate({ action: 'term', office, year, previous, memberId });
                  }}
                >
                  <label className="min-w-0 flex-1">
                    {office}
                    <select className={select} name="memberId" defaultValue={previous ?? ''}>
                      <option value="">Vacant</option>
                      {term && !members.some((m) => m.id === previous) && (
                        <option value={term.member_id}>{term.name} (inactive)</option>
                      )}
                      {options}
                    </select>
                  </label>
                  <Button type="submit" variant="outline" aria-label={'Save ' + office}>
                    Save
                  </Button>
                </form>
              );
            })}
          </div>
        </details>
        {change.isPending && <p role="status">Saving…</p>}
        {change.isSuccess && <p role="status">Saved.</p>}
        {change.isError && <p role="alert">{getErrorMessage(change.error)}</p>}
      </fieldset>
    </Card>
  );
}
