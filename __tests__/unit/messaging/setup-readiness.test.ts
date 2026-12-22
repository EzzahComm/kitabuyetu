import { nextStep, type GroupStatus } from '@/components/communications/readiness';
jest.mock('@/components/communications/common', () => ({ Panel: jest.fn() }));
const group: GroupStatus = {
  id: 'test',
  name: 'Test',
  eligible: true,
  subscribed: true,
  outreach: true,
  templates: 3,
  priced: 0,
  optedIn: 0,
  matched: 0,
  canFund: false,
  deliveryEnabled: false,
  funded: false,
};
it('shows missing consent even while pricing is pending', () => {
  expect(nextStep(group)).toMatch(/rate.*No members/);
  expect(nextStep({ ...group, templates: 0 })).toMatch(/register.*No members/);
  expect(nextStep({ ...group, optedIn: 1 })).not.toContain('No members');
});
it('distinguishes category mismatch and paused delivery', () => {
  expect(nextStep({ ...group, priced: 1, optedIn: 1 })).toContain('matching');
  expect(nextStep({ ...group, priced: 1, optedIn: 1, matched: 1, canFund: true })).toContain('paused');
});
