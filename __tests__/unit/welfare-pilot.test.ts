import { collectionMode } from '@/lib/services/welfare-pilot';
import { collect } from '@/lib/services/welfare-operations.service';
import { initiateSTKPush } from '@/lib/services/mpesa-stk.service';
const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({ withDb: (_: unknown, run: (db: unknown) => unknown) => run({ query: mockQuery }) }));
jest.mock('@/lib/services/mpesa-stk.service', () => ({ initiateSTKPush: jest.fn() }));
jest.mock('@/lib/services/mpesa-spine.service', () => ({}));
jest.mock('@/lib/services/posting-templates.service', () => ({
  resolvePostingTemplate: jest.fn(),
  buildTemplateLines: () => [{ accountCode: '1001' }, { accountCode: '2102' }],
}));
const ctx = { groupId: 'alpha', userId: 'member', role: 'member' };
const original = process.env;
beforeEach(() => {
  process.env = { ...original, MPESA_ENV: 'sandbox', WELFARE_COLLECTION_GROUPS: 'beta, alpha' };
  jest.clearAllMocks();
});
afterEach(() => {
  process.env = original;
});
it('only permits explicit groups and known environments', () => {
  expect(collectionMode('alpha')).toBe('sandbox');
  expect(collectionMode('alpha', 'production')).toBe('production');
  expect(collectionMode('alpha', 'test')).toBe('off');
  expect(collectionMode('alp')).toBe('off');
  expect(collectionMode('alpha', 'sandbox', '')).toBe('off');
});
it('pauses new prompts before reading member data', async () => {
  delete process.env.WELFARE_COLLECTION_GROUPS;
  await expect(collect(ctx, 500)).rejects.toThrow('paused');
  expect(mockQuery).not.toHaveBeenCalled();
  expect(initiateSTKPush).not.toHaveBeenCalled();
});
it('binds the sandbox prompt to the registered membership and scheme', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ phone: 'test', membership_no: 'ABC' }] })
    .mockResolvedValueOnce({ rows: [{ account_code: '1001' }, { account_code: '2102' }] });
  await collect(ctx, 500, 'scheme');
  expect(initiateSTKPush).toHaveBeenCalledWith(
    expect.objectContaining({
      groupId: 'alpha',
      purpose: 'welfare',
      amount: 500,
      initiatedBy: 'member',
      phone: 'test',
      accountReference: 'ABC',
      welfareSchemeId: 'scheme',
    }),
  );
});
