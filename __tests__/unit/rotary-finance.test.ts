import { duesAction } from '@/lib/validators/dues.schema';
import { rotaryLabels, dueDate } from '@/lib/utils/dues';

const id = 'b6532fef-3fa0-40d9-882c-4298d4b4561e';
const plan = { action: 'create', name: 'Club event', firstDue: '2026-07-01', amount: '250.50', cadence: 'once' };
test.each(Object.keys(rotaryLabels))('accepts Rotary plan %s', (kind) => {
  const rotary = kind === 'project' ? { kind, projectId: id, goal: '10000' } : { kind };
  expect(duesAction.parse({ ...plan, cadence: kind === 'subscription' ? 'yearly' : 'once', rotary })).toMatchObject({
    rotary,
  });
});
test('annual subscriptions retain their July due date', () => {
  expect(dueDate({ first_due: plan.firstDue, cadence: 'yearly' }, 1)).toBe('2027-07-01');
});
test('guest pledges cannot supply a settlement status or member id', () => {
  const guest = { action: 'guest', planId: id, requestId: id, name: 'Visitor', amount: '50' };
  expect(duesAction.parse(guest)).toEqual(guest);
  for (const invalid of [{ status: 'paid' }, { membershipId: id }, { amount: '0' }, { amount: '1.005' }, { name: ' ' }])
    expect(duesAction.safeParse({ ...guest, ...invalid }).success).toBe(false);
});
test('guest receipt lookup requires a campaign and normalises case', () => {
  const lookup = { action: 'guestMatch', pledgeId: id, receipt: ' abcd123456 ' };
  expect(duesAction.safeParse(lookup).success).toBe(false);
  expect(duesAction.parse({ ...lookup, campaignId: id })).toMatchObject({ receipt: 'ABCD123456' });
});
test('fundraising requires a linked project and positive target', () => {
  for (const rotary of [{ kind: 'project' }, { kind: 'project', projectId: id, goal: '0' }])
    expect(duesAction.safeParse({ ...plan, rotary }).success).toBe(false);
});
