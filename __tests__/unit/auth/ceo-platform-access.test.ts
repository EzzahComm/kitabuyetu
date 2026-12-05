import { NextRequest } from 'next/server';
import { withPlatformRole, withSuperAdminRole } from '@/lib/auth/middleware';

const query = jest.fn();
jest.mock('@/lib/db', () => ({
  withAdminDb: (run: (client: { query: typeof query }) => Promise<unknown>) => run({ query }),
}));

const userId = '00000000-0000-4000-8000-000000000001';

function request(role: string, audience = 'backoffice') {
  return new NextRequest('https://kitabuyetu.co.ke/api/admin/enterprise-outreach', {
    headers: { 'x-aud': audience, 'x-user-id': userId, 'x-platform-role': role },
  });
}

beforeEach(() => query.mockReset());

it('lets a current CEO use platform operations with their own identity', async () => {
  query.mockResolvedValueOnce({ rowCount: 1 });
  const handler = jest.fn(async () => new Response(null, { status: 204 }));

  expect((await withPlatformRole(request('ceo'), 'super_admin', handler)).status).toBe(204);
  expect(handler).toHaveBeenCalledWith(expect.objectContaining({ platformRole: 'ceo', userId }));
});

it('rejects a stale CEO session and a tenant token', async () => {
  query.mockResolvedValueOnce({ rowCount: 0 });
  const handler = jest.fn();

  expect((await withPlatformRole(request('ceo'), 'super_admin', handler)).status).toBe(403);
  expect((await withPlatformRole(request('ceo', 'tenant'), 'super_admin', handler)).status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});

it('restricts account operations to current super admins', async () => {
  query.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 1 });
  const handler = jest.fn(async () => new Response(null, { status: 204 }));

  expect((await withSuperAdminRole(request('ceo'), handler)).status).toBe(403);
  expect((await withSuperAdminRole(request('super_admin'), handler)).status).toBe(403);
  expect((await withSuperAdminRole(request('super_admin'), handler)).status).toBe(204);
  expect(handler).toHaveBeenCalledTimes(1);
});
