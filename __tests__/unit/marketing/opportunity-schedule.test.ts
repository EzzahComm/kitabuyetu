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

it('keeps informational notices out of the open applications filter even with open dates', () => {
  const dates = { opens: '2027-01-01', closes: '2027-01-31' };
  expect(opportunityTiming({ ...dates, noticeStatus: 'unverified' }, '2027-01-15')).toMatchObject({
    informational: true,
    canApply: false,
    applications: 'Application status unverified',
  });
  expect(opportunityTiming({ noticeStatus: 'upcoming' })).toMatchObject({
    phase: 'Upcoming',
    informational: true,
    canApply: false,
  });
  expect(opportunityTiming(dates, '2027-01-15').canApply).toBe(true);
});
