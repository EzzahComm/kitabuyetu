import { ForbiddenError, NotFoundError } from '@/lib/utils/errors';
const auth = jest.fn();
const read = jest.fn();
jest.mock('@/lib/enterprise-integration/auth', () => ({
  authenticateEnterpriseClient: (...args: unknown[]) => auth(...args),
}));
jest.mock('@/lib/enterprise-integration/impact', () => ({
  readEnterpriseImpactRelease: (...args: unknown[]) => read(...args),
}));
import { GET } from '@/app/api/partner/v1/groups/[groupId]/projects/[projectId]/impact/releases/[releaseId]/route';
const id = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const params = { groupId: id(1), projectId: id(2), releaseId: id(3) };
const client = { organizationId: id(4) };
const req = new Request(
  'https://example.invalid/api/partner/v1/groups/' +
    params.groupId +
    '/projects/' +
    params.projectId +
    '/impact/releases/' +
    params.releaseId,
);
beforeEach(() => {
  auth.mockReset().mockResolvedValue(client);
  read.mockReset().mockResolvedValue({ id: id(3), snapshot: {} });
});
it('authenticates with the dedicated scope and exact route tuple, not shared caching', async () => {
  const result = await GET(req, { params: Promise.resolve(params) });
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(auth).toHaveBeenCalledWith(req, 'impact.read');
  expect(read).toHaveBeenCalledWith(client, id(1), id(2), id(3));
});
it('does not read data without scope or for malformed IDs, and denies missing grants without caching', async () => {
  auth.mockRejectedValueOnce(new ForbiddenError('scope'));
  const denied = await GET(req, { params: Promise.resolve(params) });
  expect(denied.status).toBe(403);
  expect(denied.headers.get('cache-control')).toBe('private, no-store');
  expect(read).not.toHaveBeenCalled();
  const invalid = await GET(req, { params: Promise.resolve({ ...params, releaseId: 'invalid' }) });
  expect(invalid.status).toBeGreaterThanOrEqual(400);
  expect(read).not.toHaveBeenCalled();
  read.mockRejectedValueOnce(new NotFoundError('Release'));
  const missing = await GET(req, { params: Promise.resolve(params) });
  expect(missing.status).toBe(404);
  expect(missing.headers.get('cache-control')).toBe('private, no-store');
});
