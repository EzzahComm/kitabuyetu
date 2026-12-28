import { clubDate, rotaryYear } from '@/lib/groups/rotary';
import { RotaryChange } from '@/lib/services/rotary-records';

test('Rotary year changes at midnight in Kenya', () => {
  expect(rotaryYear(clubDate(new Date('2026-06-30T20:59:59Z')))).toBe(2025);
  expect(rotaryYear(clubDate(new Date('2026-06-30T21:00:00Z')))).toBe(2026);
});
const memberId = 'c4633474-f4d8-4f1a-afc5-94083adc9a69';
test('profile validates dates and preserves leading zeros', () => {
  const profile = {
    action: 'profile',
    memberId,
    classification: 'Teaching',
    inductionDate: '2024-02-29',
    rotaryNumber: '00123',
    revision: 0,
  };
  expect(RotaryChange.parse(profile)).toEqual(profile);
  for (const inductionDate of ['2023-02-29', '9999-03-01'])
    expect(RotaryChange.safeParse({ ...profile, inductionDate }).success).toBe(false);
  expect(RotaryChange.safeParse({ ...profile, rotaryNumber: '1e6' }).success).toBe(false);
});
test('terms accept only annual offices and no role changes', () => {
  const term = { action: 'term', memberId, previous: null, year: 2026, office: 'President' };
  expect(RotaryChange.parse(term)).toEqual(term);
  for (const extra of [{ role: 'chairperson' }, { year: 2026.2 }, { office: 'admin' }])
    expect(RotaryChange.safeParse({ ...term, ...extra }).success).toBe(false);
});
