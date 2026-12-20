import { assessCustomer } from '@/lib/services/customer-health';
const complete = {
  type: 'ngo',
  contact: true,
  lead: true,
  staff: 2,
  groups: true,
  programme: true,
  allowStaff: true,
  allowGroups: true,
  allowProgramme: true,
  age: 20,
  idle: 0,
};
it('keeps setup separate from recency and protects the initial three days', () => {
  expect(assessCustomer(complete)).toMatchObject({ score: 100, progress: 100, band: 'Healthy' });
  expect(assessCustomer({ ...complete, idle: 7 })).toMatchObject({
    inactive: true,
    needsHelp: true,
    progress: 100,
    band: 'Engaged',
  });
  expect(assessCustomer({ ...complete, idle: null, age: 2 })).toMatchObject({
    band: 'New',
    needsHelp: false,
    inactive: false,
  });
});
it('uses only applicable setup tasks', () => {
  expect(
    assessCustomer({ ...complete, type: 'faith_based', programme: false, allowStaff: false, staff: 1 }),
  ).toMatchObject({ progress: 100, steps: [{ done: true }, { done: true }, { label: 'Link a ministry group' }] });
  expect(assessCustomer({ ...complete, allowProgramme: false, programme: false }).progress).toBe(100);
});
