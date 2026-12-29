import type { PoolClient } from 'pg';
import type { AuthContext } from '@/types/api.types';
import { assertEntitlement, requiredEntitlement } from '@/lib/auth/subscription-gate';
import { schemeAction } from '@/lib/welfare/schemes';
import { statementCSV } from '@/lib/welfare/statement';
import { settleCollection } from '@/lib/services/welfare-operations.service';
import type { StkRequestRow } from '@/lib/services/mpesa-allocation.service';
import { StkPushSchema } from '@/lib/validators/mpesa.schema';
import { PLAN_MONTHLY_FEES } from '@/types/enums';
import { postTemplatedJournal } from '@/lib/services/posting-templates.service';
import { markSpineAllocated } from '@/lib/services/mpesa-spine.service';
const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({ withAdminDb: (fn: (db: unknown) => unknown) => fn({ query: mockQuery }) }));
jest.mock('@/lib/services/posting-templates.service', () => ({ postTemplatedJournal: jest.fn() }));
jest.mock('@/lib/services/mpesa-spine.service', () => ({ markSpineAllocated: jest.fn() }));
const auth = { role: 'member', groupId: 'g' } as AuthContext;
beforeEach(() => jest.clearAllMocks());
it('allows welfare through either subscription and denies loans on a welfare plan', async () => {
  const required = requiredEntitlement('/api/v1/welfare/schemes');
  expect(required).toBe('welfare_yetu');
  mockQuery.mockResolvedValue({ rows: [{ product: 'welfare_yetu' }] });
  await expect(assertEntitlement(auth, required)).resolves.toBeUndefined();
  await expect(assertEntitlement(auth, requiredEntitlement('/api/v1/loans'))).rejects.toThrow();
  mockQuery.mockResolvedValue({ rows: [{ product: 'kitabu_yetu' }] });
  await expect(assertEntitlement(auth, required)).resolves.toBeUndefined();
  mockQuery.mockResolvedValue({ rows: [{ product: 'chama_reminder' }] });
  await expect(assertEntitlement(auth, required)).rejects.toThrow();
});
it('accepts a dedicated plan checkout but no generic welfare money prompts', () => {
  const input = {
    phone: '0712345678',
    amount: PLAN_MONTHLY_FEES.welfare_yetu.starter,
    accountReference: 'WELFARE',
    description: 'Welfare',
    product: 'welfare_yetu',
    planType: 'starter',
    purpose: 'subscription',
  };
  expect(StkPushSchema.safeParse(input).success).toBe(true);
  expect(StkPushSchema.safeParse({ ...input, purpose: 'welfare' }).success).toBe(false);
});
it('validates appeals and waiting periods', () => {
  const base = {
    action: 'create',
    name: 'Emergency',
    benefitLimit: 500,
    minimumPaid: 0,
    appeal: { target: 10000, deadline: '2030-02-28' },
  };
  expect(schemeAction.safeParse(base).success).toBe(true);
  expect(schemeAction.safeParse({ ...base, waitingDays: -1 }).success).toBe(false);
  expect(schemeAction.safeParse({ ...base, appeal: { target: 0, deadline: '2030-02-30' } }).success).toBe(false);
});
it('quotes member-controlled CSV fields and neutralises spreadsheet formulas', () => {
  const csv = statementCSV({
    memberCode: '123',
    rows: [{ created_at: '2026-01-01', scheme: '=1+1', amount: '10', mpesa_receipt_number: 'a"b' }],
  });
  expect(csv).toContain('"\'=1+1"');
  expect(csv).toContain('"a""b"');
});
const stk = {
  id: 'stk',
  initiated_by: 'member',
  group_id: 'group',
  welfare_scheme_id: 'scheme',
  amount: '500',
} as StkRequestRow;
const input = { receipt: 'TEST', amount: 500, phone: 'unknown', rawBody: '' };
const db = { query: mockQuery } as unknown as PoolClient;
it('does not allocate a mismatched receipt or replay', async () => {
  expect(await settleCollection(db, stk, { ...input, amount: 499 })).toBe(false);
  expect(mockQuery).not.toHaveBeenCalled();
  mockQuery.mockResolvedValueOnce({ rows: [] });
  expect(await settleCollection(db, stk, input)).toBe(false);
  expect(postTemplatedJournal).not.toHaveBeenCalled();
});
it('credits the bound member and scheme then posts a liability journal', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 'entry', group_membership_id: 'membership' }] });
  jest.mocked(postTemplatedJournal).mockResolvedValueOnce('journal');
  expect(await settleCollection(db, stk, input)).toBe(true);
  expect(mockQuery.mock.calls[0][1]).toEqual(['group', 'member', 'TEST', 500, 'scheme', 'stk']);
  expect(markSpineAllocated).toHaveBeenCalledWith(
    db,
    'TEST',
    expect.objectContaining({ detail: expect.objectContaining({ journal: 'journal' }) }),
  );
});
