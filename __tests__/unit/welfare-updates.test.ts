import type { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/v1/welfare/updates/route';
import { label, noticeText, updateAction } from '@/lib/welfare/updates';
import { applyUpdate, updates } from '@/lib/services/welfare-updates';

const mockUser = { groupId: 'group', userId: 'self', role: 'member', permissions: ['welfare.view'] };
jest.mock('@/lib/auth/welfare-access', () => ({
  withWelfareAccess: (_: unknown, permission: string, handler: (u: unknown) => unknown) => handler(mockUser),
}));
jest.mock('@/lib/services/welfare-updates', () => ({ applyUpdate: jest.fn(), updates: jest.fn() }));
jest.mock('@/lib/utils/response', () => ({ ok: (data: unknown) => data }));
beforeEach(() => {
  jest.clearAllMocks();
  mockUser.permissions = ['welfare.view'];
});
const id = '11223344-2233-4455-8888-112233445566';
const post = (data: unknown) => POST({ json: async () => data } as NextRequest);
const announce = { action: 'announce', id, body: 'Meeting tomorrow' };
it('limits the queue to managers', async () => {
  const req = { nextUrl: new URL('https://example.org/?groupId=other') } as unknown as NextRequest;
  await GET(req);
  expect(updates).toHaveBeenCalledWith(mockUser, false, 1);
  mockUser.permissions.push('welfare.manage');
  await GET(req);
  expect(updates).toHaveBeenLastCalledWith(mockUser, true, 1);
});
it('allows personal read acknowledgements without permitting identity overrides', async () => {
  await post({ action: 'read', id });
  expect(applyUpdate).toHaveBeenCalledWith(mockUser, { action: 'read', id });
  await expect(post({ action: 'read', id, userId: 'another' })).rejects.toThrow();
});
it.each([announce, { action: 'window', hours: 12 }])('requires manager permission for $action', async (data) => {
  await expect(post(data)).rejects.toThrow('welfare.manage');
  expect(applyUpdate).not.toHaveBeenCalled();
  mockUser.permissions.push('welfare.manage');
  await post(data);
  expect(applyUpdate).toHaveBeenCalledWith(mockUser, data);
});
it('bounds review windows and notice length', () => {
  for (const hours of [0, 721, 1.5]) expect(updateAction.safeParse({ action: 'window', hours }).success).toBe(false);
  for (const body of ['   ', 'a'.repeat(601)])
    expect(updateAction.safeParse({ ...announce, body }).success).toBe(false);
});
it('selects Kiswahili for automated notices and preserves announcements verbatim', () => {
  const item = {
    id,
    reference_type: 'welfare:approved',
    body: 'Approved\nImeidhinishwa',
    created_at: '',
    is_read: false,
  };
  expect(noticeText(item, true)).toBe('Imeidhinishwa');
  expect(noticeText(item, false)).toBe('Approved');
  expect(noticeText({ ...item, reference_type: 'welfare:announcement' }, true)).toBe(item.body);
  expect(label('hospital', true)).toBe('Hospitali');
});
