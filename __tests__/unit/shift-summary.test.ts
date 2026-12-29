import { shiftSummary } from '@/components/club/shift-summary';

test('unmarked volunteers and explicit absences count separately', () => {
  expect(shiftSummary([null, 0, 90, 15].map((minutes) => ({ minutes })))).toEqual({
    minutes: 105,
    served: 2,
    absent: 1,
    pending: 1,
  });
});

test('an empty shift has no outstanding records', () => {
  expect(shiftSummary([])).toEqual({ minutes: 0, served: 0, absent: 0, pending: 0 });
});
