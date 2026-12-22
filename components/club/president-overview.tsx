'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';
import type { ClubOverview } from '@/lib/services/club-overview.service';

export function PresidentOverview() {
  const { user } = useAuth();
  const groupId = isTenantUser(user) ? user.groupId : undefined;
  const template = useWorkspaceTemplate();
  const canManage = useHasPermission('meetings.manage');
  const enabled = Boolean(groupId && canManage && template?.templateId === 'rotary-club@1');
  const { data, isError } = useQuery({
    queryKey: ['club-overview', groupId],
    queryFn: () => api.get<ClubOverview>('/meetings/club/overview'),
    enabled,
    retry: false,
  });
  if (!enabled) return null;
  return (
    <section aria-labelledby="club-overview-heading" className="rounded-xl border p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="club-overview-heading" className="text-lg font-semibold">
          Club overview
        </h2>
        <Link className="text-sm underline" href="/meetings/club">
          Committees and volunteers
        </Link>
      </div>
      {isError && <p role="alert">Club figures are unavailable. Please try again.</p>}
      {!data && !isError && <p role="status">Loading club figures…</p>}
      {data && (
        <>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ['Active members', data.members],
                ['Completed meetings · 90 days', data.meetingsLast90Days],
                ['Active service projects', data.activeProjects],
                ['Active committees', data.activeCommittees],
                ['Upcoming volunteer shifts', data.scheduledShifts],
                [
                  'Recorded volunteer hours',
                  `${Math.floor(data.recordedVolunteerMinutes / 60)}h ${data.recordedVolunteerMinutes % 60}m`,
                ],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-lg bg-muted p-3">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm">
            {data.attendanceMarks
              ? `Club attendance · ${data.attendedMarks} of ${data.attendanceMarks} recorded marks in completed meetings over 90 days.`
              : 'No attendance marks yet. Record a completed meeting to see a club attendance summary.'}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Club-recorded figures. This is not an official Rotary attendance report.
          </p>
        </>
      )}
    </section>
  );
}
