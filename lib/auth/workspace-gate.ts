import type { NextRequest } from 'next/server';
import type { AuthContext } from '@/types/api.types';
import { withDb } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';
import { requiredWorkspaceModule, type WorkspaceModules, type WorkspaceRequirement } from '@/lib/groups/workspace';

const workspaceCache = new Map<string, { modules: WorkspaceModules; expiresAt: number }>();
const cacheTtlMs = 30_000;
const maxCachedGroups = 10_000;

export function __resetWorkspaceCache() {
  workspaceCache.clear();
}

export async function assertWorkspaceAccess(req: NextRequest, auth: AuthContext) {
  const required = requiredWorkspaceModule(req.nextUrl.pathname);
  if (required) await assertGroupModule(auth, required);
}

export async function assertGroupModule(auth: AuthContext, required: WorkspaceRequirement) {
  const options = typeof required === 'string' ? (required === 'unavailable' ? [] : [required]) : required;
  const allows = (modules: WorkspaceModules | undefined) =>
    modules === null || options.some((option) => modules?.includes(option));
  const cached = workspaceCache.get(auth.groupId);
  // Workspace settings are additive. Refresh on a miss or denial so a newly
  // enabled module works immediately, including on another application instance.
  if (cached && cached.expiresAt > Date.now() && allows(cached.modules)) return;

  const { rows } = await withDb(auth, (db) =>
    db.query<{ workspace_modules: WorkspaceModules }>('SELECT workspace_modules FROM groups WHERE id = $1', [
      auth.groupId,
    ]),
  );
  const modules = rows[0]?.workspace_modules;
  if (!allows(modules) || modules === undefined) {
    throw new ForbiddenError('This feature is unavailable in the current group workspace.');
  }
  if (workspaceCache.size >= maxCachedGroups && !workspaceCache.has(auth.groupId)) {
    const oldest = workspaceCache.keys().next();
    if (!oldest.done) workspaceCache.delete(oldest.value);
  }
  workspaceCache.set(auth.groupId, { modules, expiresAt: Date.now() + cacheTtlMs });
}
