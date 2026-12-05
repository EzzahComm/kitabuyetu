import { NextRequest } from 'next/server';
import { withDb } from '@/lib/db';
import { __resetWorkspaceCache, assertWorkspaceAccess } from '@/lib/auth/workspace-gate';
import { canUseWorkspacePage, requiredWorkspaceModule } from '@/lib/groups/workspace';
import { WorkspaceModuleListSchema } from '@/lib/groups/workspace.schema';
import { CreateAdditionalGroupSchema } from '@/lib/validators/auth.schema';

jest.mock('@/lib/db', () => ({ withDb: jest.fn() }));

const read = jest.mocked(withDb);
const auth = { groupId: 'welfare-group', userId: 'member', role: 'member' } as const;
const request = (path: string) => new NextRequest(`http://localhost${path}`);

beforeEach(() => {
  __resetWorkspaceCache();
  read.mockReset();
});

it('enforces the current group’s choice on direct reads and mutation paths', async () => {
  read.mockResolvedValue({ rows: [{ workspace_modules: ['welfare'] }] });
  await expect(assertWorkspaceAccess(request('/api/v1/welfare/last-mile'), auth)).resolves.toBeUndefined();
  await expect(assertWorkspaceAccess(request('/api/v1/contributions/plan'), auth)).resolves.toBeUndefined();
  await expect(assertWorkspaceAccess(request('/api/v1/contributions'), auth)).rejects.toThrow('unavailable');
  await expect(assertWorkspaceAccess(request('/api/v1/loans'), auth)).rejects.toThrow('unavailable');
  await expect(assertWorkspaceAccess(request('/api/v1/projects'), auth)).rejects.toThrow('unavailable');
  await expect(assertWorkspaceAccess(request('/api/v1/groups/programs/1'), auth)).rejects.toThrow('unavailable');
  expect(read.mock.calls.every(([ctx]) => ctx.groupId === auth.groupId)).toBe(true);
  expect(canUseWorkspacePage(['welfare'], '/welfare')).toBe(true);
  expect(canUseWorkspacePage(['welfare'], '/loans/1')).toBe(false);
});

it('keeps full-workspace groups compatible and billing reachable', async () => {
  await expect(assertWorkspaceAccess(request('/api/v1/billing/entitlements'), auth)).resolves.toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValue({ rows: [{ workspace_modules: null }] });
  await expect(assertWorkspaceAccess(request('/api/v1/loans'), auth)).resolves.toBeUndefined();
  expect(requiredWorkspaceModule('/api/v1/loans-other')).toBe('unavailable');
});

it('rejects empty, duplicated and unknown module selections', () => {
  expect(WorkspaceModuleListSchema.safeParse([]).success).toBe(false);
  expect(WorkspaceModuleListSchema.safeParse(['welfare', 'welfare']).success).toBe(false);
  expect(WorkspaceModuleListSchema.safeParse(['everything']).success).toBe(false);
  const input = {
    groupName: 'Umoja Welfare',
    groupType: 'chama',
    creatorRole: 'chairperson',
    countyId: '75a3e287-5477-4997-8f80-62fd4d1cae40',
    workspaceModules: ['welfare'],
  };
  expect(CreateAdditionalGroupSchema.parse(input).workspaceModules).toEqual(['welfare']);
});

it('reuses workspace grants and refreshes a cached denial after a module is enabled', async () => {
  read.mockResolvedValueOnce({ rows: [{ workspace_modules: ['welfare'] }] });
  await assertWorkspaceAccess(request('/api/v1/welfare'), auth);
  await assertWorkspaceAccess(request('/api/v1/welfare/last-mile'), auth);
  expect(read).toHaveBeenCalledTimes(1);

  read.mockResolvedValueOnce({ rows: [{ workspace_modules: ['welfare', 'loans'] }] });
  await expect(assertWorkspaceAccess(request('/api/v1/loans'), auth)).resolves.toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});
