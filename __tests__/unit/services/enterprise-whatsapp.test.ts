import { milestone } from '@/lib/services/enterprise-whatsapp';

const fact = {
  trialAge: 0,
  remaining: 60,
  paid: false,
  grace: 5,
  progress: 40,
  invoice: false,
  receipt: null,
  cycle: '1',
  billing: true,
  onboarding: true,
};
it.each([
  [0, 'welcome'],
  [3, 'activation'],
  [7, 'setup'],
  [14, 'checkin'],
  [30, 'review'],
  [45, 'summary'],
  [55, 'expiring'],
  [59, 'final'],
  [60, 'expired'],
  [63, 'overdue'],
  [66, null],
] as const)('chooses a single milestone at day %i', (trialAge, kind) => {
  expect(milestone({ ...fact, trialAge, remaining: 60 - trialAge })).toBe(kind);
});
it('requires applicable evidence, consent and current coverage', () => {
  expect(milestone({ ...fact, trialAge: 3, progress: 100 })).toBeNull();
  expect(milestone({ ...fact, trialAge: null })).toBeNull();
  expect(milestone({ ...fact, trialAge: 45, progress: null })).toBeNull();
  expect(milestone({ ...fact, onboarding: false })).toBeNull();
  expect(milestone({ ...fact, billing: false, receipt: 'EN1', onboarding: false })).toBeNull();
  expect(milestone({ ...fact, remaining: 5, invoice: true })).toBe('invoice');
  expect(milestone({ ...fact, paid: true, remaining: 29 })).toBeNull();
  expect(milestone({ ...fact, paid: true, remaining: 7 })).toBe('renewal_7');
  expect(milestone({ ...fact, paid: true, remaining: 1, receipt: 'EN1' })).toBe('receipt');
});
