import { nairobiDay, opportunityTiming, scheduleSchema } from '@/lib/opportunity-schedule';

it('keeps a programme visible after its intake deadline, including both end dates in Nairobi', () => {
  const s = { opens: '2027-02-01', closes: '2027-02-05', start: '2027-02-03', end: '2027-02-10' };
  expect(opportunityTiming(s, '2027-01-31')).toMatchObject({ phase: 'Upcoming', canApply: false });
  expect(opportunityTiming(s, s.opens).canApply).toBe(true);
  expect(opportunityTiming(s, nairobiDay(new Date('2027-02-05T20:59:59Z')))).toMatchObject({
    phase: 'Ongoing',
    canApply: true,
  });
  expect(opportunityTiming(s, nairobiDay(new Date('2027-02-05T21:00:00Z')))).toMatchObject({
    phase: 'Ongoing',
    canApply: false,
  });
  expect(opportunityTiming(s, s.end).phase).toBe('Ongoing');
  expect(opportunityTiming(s, '2027-02-11').phase).toBe('Completed');
  expect(opportunityTiming(undefined).canApply).toBe(true);
});
it('rejects invalid dates, reversed windows and unknown public fields', () => {
  for (const schedule of [
    { opens: '2026-02-29' },
    { opens: '2027-01-02', closes: '2027-01-01' },
    { start: '2027-01-05', end: '2027-01-10', closes: '2027-01-11' },
    { private_note: 'private' },
  ]) {
    expect(scheduleSchema.safeParse(schedule).success).toBe(false);
  }
});

it.each(['upcoming', 'unverified'])('blocks %s notices even during an active application window', (noticeStatus) => {
  const dates = { opens: '2027-01-01', closes: '2027-01-31' };
  const schedule = scheduleSchema.parse({ ...dates, noticeStatus });
  const timing = opportunityTiming(schedule, '2027-01-15');
  expect(timing.canApply).toBe(false);
  expect(timing.informational).toBe(true);
  expect(timing.summary).toBe(
    noticeStatus === 'upcoming' ? 'Upcoming · Applications have not opened' : 'Application status unverified',
  );
  expect(opportunityTiming(dates, '2027-01-15').canApply).toBe(true);
});
