import { z } from 'zod';

const noticeStatuses = {
  upcoming: 'Upcoming · Applications have not opened',
  unverified: 'Application status unverified',
} as const;

const date = z.iso.date().optional();
export const scheduleSchema = z
  .strictObject({
    noticeStatus: z.enum(['upcoming', 'unverified']).optional(),
    start: date,
    end: date,
    opens: date,
    closes: date,
    location: z.string().trim().max(100).optional(),
    eligibility: z.string().trim().max(240).optional(),
  })
  .refine((s) => !s.end || (!!s.start && s.start <= s.end), 'Provide a start date on or before the end date.')
  .refine((s) => !s.opens || !s.closes || s.opens <= s.closes, 'Applications must open by the deadline.')
  .refine((s) => !s.end || (s.closes ?? s.opens ?? '') <= s.end, 'Applications cannot run past the programme end.');

export type Schedule = z.infer<typeof scheduleSchema>;
export function nairobiDay(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(now);
}
function label(day: string) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
export function opportunityTiming(s: Schedule = {}, today = nairobiDay()) {
  const phase =
    s.end && today > s.end ? 'Completed' : s.start && today < s.start ? 'Upcoming' : s.start ? 'Ongoing' : null;
  const deadline = s.closes ?? s.end;
  const closed = !!deadline && today > deadline;
  const pending = !!s.opens && today < s.opens;
  const applications = closed
    ? 'Applications closed'
    : pending
      ? 'Opens ' + label(s.opens!)
      : deadline
        ? 'Apply by ' + label(deadline)
        : 'Applications open';
  const notice = s.noticeStatus ? noticeStatuses[s.noticeStatus] : undefined;
  return {
    summary: notice ?? [phase, applications].filter(Boolean).join(' · '),
    phase: s.noticeStatus === 'upcoming' ? 'Upcoming' : phase,
    applications: notice ?? applications,
    informational: Boolean(notice),
    closed,
    canApply: !notice && !closed && !pending,
    dates: s.start ? label(s.start) + (s.end ? ' – ' + label(s.end) : '') : null,
  };
}
