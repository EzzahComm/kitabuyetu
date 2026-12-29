import { schemeAction } from '@/lib/welfare/schemes';
import { canUseWorkspacePage, isWelfareOnly, requiredWorkspaceModule } from '@/lib/groups/workspace';
import { welfareService } from '@/lib/services/welfare.service';

const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({
  withDb: (_ctx: unknown, run: (client: unknown) => unknown) => run({ query: mockQuery }),
  withTransaction: (_ctx: unknown, run: (client: unknown) => unknown) => run({ query: mockQuery }),
}));

const ctx = { groupId: 'group', userId: 'officer', role: 'treasurer' };
const request = { member_id: 'member', status: 'pending', amount_requested: '500' };
const approve = () => welfareService.reviewRequest(ctx, 'id', { action: 'approve' });

beforeEach(() => mockQuery.mockReset());

it('distinguishes standalone groups while retaining integrated welfare access', () => {
  expect(isWelfareOnly(['welfare'])).toBe(true);
  expect(isWelfareOnly(['welfare', 'loans'])).toBe(false);
  expect(isWelfareOnly(null)).toBe(false);
  expect(canUseWorkspacePage(null, '/welfare')).toBe(true);
  expect(canUseWorkspacePage(['welfare'], '/loans')).toBe(false);
  expect(requiredWorkspaceModule('/api/v1/welfare/pool')).toBe('welfare');
  expect(requiredWorkspaceModule('/api/v1/loans')).toBe('loans');
});

it('stops self-review before writing', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...request, member_id: ctx.userId }] });
  await expect(approve()).rejects.toThrow('Another officer');
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

it.each([
  [false, true, 'Insufficient'],
  [true, false, 'exceeds'],
])('rejects invalid awards %s %s', async (funded, within_request, message) => {
  mockQuery
    .mockResolvedValueOnce({ rows: [request] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rows: [{ funded, within_request }] });
  await expect(approve()).rejects.toThrow(String(message));
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls[1][0]).toContain('pg_advisory_xact_lock');
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

it('records the actual award when the reviewer accepts the full amount', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [request] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rows: [{ funded: true, within_request: true }] })
    .mockResolvedValueOnce({ rows: [{ status: 'approved' }] });
  await expect(approve()).resolves.toEqual({ status: 'approved' });
  expect(JSON.parse(mockQuery.mock.calls[4][1][6]).amount_approved).toBe('500');
});

const schemeId = '29d5e918-1f08-4f23-a9ea-7bc803780f89';
const receiptId = '7aa7ac31-72a0-4565-8cf7-ec8e033adc84';

it('validates scheme rules and reserves the general fund name', () => {
  const input = { action: 'create', name: 'Medical', minimumPaid: 0, benefitLimit: 500 };
  expect(schemeAction.safeParse(input).success).toBe(true);
  for (const patch of [
    { name: ' General Welfare ' },
    { minimumPaid: -1 },
    { benefitLimit: 0 },
    { minimumPaid: 0.001 },
  ]) {
    expect(schemeAction.safeParse({ ...input, ...patch }).success).toBe(false);
  }
});
it('does not accept an amount or member override for an existing receipt', () => {
  expect(schemeAction.safeParse({ action: 'allocate', schemeId, receiptId, amount: 5 }).success).toBe(false);
});
it('blocks assignments without uncommitted money and writes no audit success', async () => {
  mockQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [] });
  await expect(welfareService.manageScheme(ctx, { action: 'allocate', schemeId, receiptId })).rejects.toThrow(
    'available general balance',
  );
  expect(mockQuery.mock.calls[1][1]).toEqual([ctx.groupId, 'general', schemeId, receiptId]);
  expect(mockQuery).toHaveBeenCalledTimes(2);
});
it('checks only the requested scheme when approving', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ ...request, scheme_id: schemeId }] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rows: [{ within_request: true, funded: false }] });
  await expect(approve()).rejects.toThrow('Insufficient');
  expect(mockQuery.mock.calls[2][1][1]).toBe(schemeId);
});

import { pilotChecks } from '@/lib/welfare/setup';
it('limits non-managing officers to their own requests and contribution receipts', async () => {
  mockQuery.mockResolvedValue({ rows: [{ count: '0' }] });
  const page = { page: 1, limit: 20 };
  await welfareService.listRequests(ctx, { ...page, memberId: 'other' });
  await welfareService.getById(ctx, 'id');
  await welfareService.listPoolContributions(ctx, page);
  expect(mockQuery.mock.calls[0][1]).toEqual(['group', 'officer', 'officer', 20, 0]);
  expect(mockQuery.mock.calls[1][1]).toEqual(['group', 'officer']);
  expect(mockQuery.mock.calls[2][1]).toEqual(['id', 'group', 'officer']);
  expect(mockQuery.mock.calls[3][1]).toEqual(['group', 'officer', 20, 0]);
  expect(mockQuery.mock.calls[4][1]).toEqual(['group', 'officer']);
});
it('keeps manager searches and receipt history within the current group', async () => {
  mockQuery.mockResolvedValue({ rows: [{ count: '0' }] });
  const page = { page: 1, limit: 20 };
  await welfareService.listRequests(ctx, { ...page, memberId: 'other' }, true);
  await welfareService.getById(ctx, 'id', true);
  await welfareService.listPoolContributions(ctx, page, true);
  expect(mockQuery.mock.calls[1][1]).toEqual(['group', 'other']);
  expect(mockQuery.mock.calls[2][1]).toEqual(['id', 'group']);
  expect(mockQuery.mock.calls[4][1]).toEqual(['group']);
});
it('accounts for a manager making a claim under two-person review', () => {
  const group = { members: 4, reviewers: 2, approvals: 2, schemes: 1, confirmed: false };
  expect(pilotChecks(group).map((c) => c.done)).toEqual([true, false, true, false]);
  expect(pilotChecks({ ...group, reviewers: 3, confirmed: true }).every((c) => c.done)).toBe(true);
});
