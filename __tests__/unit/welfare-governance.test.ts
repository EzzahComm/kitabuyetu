import { schedule, beneficiaryAction } from '@/lib/welfare/governance';
import { schemeAction } from '@/lib/welfare/schemes';
import { welfareService } from '@/lib/services/welfare.service';
const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({
  withTransaction: (_: unknown, run: (db: unknown) => unknown) => run({ query: mockQuery }),
}));
const officer = { userId: 'officer', groupId: 'group', role: 'chairperson' };
const proposal = {
  member_id: 'applicant',
  status: 'under_review',
  proposed_amount: '250.00',
  amount_requested: '300',
  approvals_required: 2,
};
beforeEach(() => mockQuery.mockReset());

it('preserves old scheme defaults and rejects invalid thresholds', () => {
  const base = { action: 'create', name: 'Care', minimumPaid: 0, benefitLimit: 300 };
  expect(schemeAction.parse(base)).toMatchObject({ monthlyDue: 0, approvalsRequired: 1 });
  expect(schemeAction.safeParse({ ...base, approvalsRequired: 0 }).success).toBe(false);
  expect(schemeAction.safeParse({ ...base, monthlyDue: -20 }).success).toBe(false);
});
it('does not accept a member override or blank name', () => {
  const input = { action: 'add', fullName: 'Robin Doe', relationship: 'Guardian' };
  expect(beneficiaryAction.safeParse({ ...input, memberId: 'other' }).success).toBe(false);
  expect(beneficiaryAction.safeParse({ ...input, fullName: '  ' }).success).toBe(false);
});
const account = {
  member_name: 'Test',
  start_month: '2023-12',
  today: '2024-02-29',
  monthly_due: '100.25',
  paid: '120.10',
};
it('distinguishes overdue balances from current dues through leap day', () => {
  expect(schedule(account)).toEqual({ arrears: 80.4, outstanding: 180.65, deadline: '2024-02-29', credit: 0 });
  expect(schedule({ ...account, today: '2024-03-01' }).arrears).toBe(180.65);
});
it('applies advances to the oldest unpaid period', () => {
  expect(schedule({ ...account, paid: '401' })).toEqual({
    arrears: 0,
    outstanding: 0,
    deadline: '2024-04-30',
    credit: 100.25,
  });
});
it('does not treat a stale first vote as final approval', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [proposal] }).mockResolvedValueOnce({ rows: [{ id: 'active' }] });
  await expect(welfareService.reviewRequest(officer, 'case', { action: 'approve' })).rejects.toThrow('stage changed');
  expect(mockQuery).toHaveBeenCalledTimes(2);
});
it('prevents an officer from deciding twice', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [proposal] })
    .mockResolvedValueOnce({ rows: [{ id: 'active' }] })
    .mockResolvedValueOnce({ rows: [] });
  await expect(
    welfareService.reviewRequest(officer, 'case', { action: 'approve', confirmProposal: true }),
  ).rejects.toThrow('different officer');
});
it('keeps the proposal fixed for confirmation', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [proposal] })
    .mockResolvedValueOnce({ rows: [{ id: 'active' }] })
    .mockResolvedValueOnce({ rows: [{ officer_id: 'other' }] });
  await expect(
    welfareService.reviewRequest(officer, 'case', { action: 'approve', confirmProposal: true, amountApproved: 251 }),
  ).rejects.toThrow('cannot change');
});
