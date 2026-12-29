import type { NextRequest } from 'next/server';
import { GET } from '@/app/api/v1/welfare/payments/route';
const mockQuery = jest.fn();
const mockAccess = jest.fn();
jest.mock('@/lib/auth/welfare-access', () => ({
  withWelfareAccess: (_: unknown, permission: string, run: (ctx: unknown) => unknown) => {
    mockAccess(permission);
    return run({ groupId: 'group', userId: 'self' });
  },
}));
jest.mock('@/lib/db', () => ({ withDb: (_: unknown, run: (db: unknown) => unknown) => run({ query: mockQuery }) }));
jest.mock('@/lib/utils/response', () => ({ ok: (data: unknown) => data }));
const get = (search: string) => GET({ nextUrl: new URL('https://example.org/?' + search) } as unknown as NextRequest);
beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [] });
});
it('ignores client identity overrides for personal history', async () => {
  await get('groupId=other&userId=other');
  expect(mockAccess).toHaveBeenCalledWith('welfare.request');
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('t.initiated_by=$3'), ['group', 0, 'self']);
});
it.each(['stale', 'failed', 'unmatched'])('requires manager access for %s and limits results', async (filter) => {
  mockQuery.mockResolvedValueOnce({ rows: Array.from({ length: 11 }, (_, id) => ({ id })) });
  const result = await get('page=2&filter=' + filter);
  expect(mockAccess).toHaveBeenCalledWith('welfare.manage');
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('t.group_id=$1'), ['group', 10]);
  expect(result).toMatchObject({ more: true });
  expect(result).toHaveProperty('items.length', 10);
});
it.each(['filter=unknown', 'page=0', 'page=1.5'])('rejects invalid query %s', async (search) => {
  await expect(get(search)).rejects.toThrow();
  expect(mockQuery).not.toHaveBeenCalled();
});
