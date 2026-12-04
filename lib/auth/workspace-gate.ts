import type { NextRequest } from 'next/server';
import type { AuthContext } from '@/types/api.types';
import { withDb } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';
import { requiredWorkspaceModule, type WorkspaceModules, type WorkspaceRequirement } from '@/lib/groups/workspace';

export async function assertWorkspaceAccess(req: NextRequest, auth: AuthContext) {
  const required = requiredWorkspaceModule(req.nextUrl.pathname);
  if (required) await assertGroupModule(auth, required);
}

export async function assertGroupModule(auth: AuthContext, required: WorkspaceRequirement) {
  const { rows } = await withDb(auth, (db) =>
    db.query<{ workspace_modules: WorkspaceModules }>('SELECT workspace_modules FROM groups WHERE id = $1', [
      auth.groupId,
    ]),
  );
  const group = rows[0];
  const modules = group?.workspace_modules;
  const options = typeof required === 'string' ? (required === 'unavailable' ? [] : [required]) : required;
  if (modules !== null && !options.some((option) => modules?.includes(option))) {
    throw new ForbiddenError('This feature is unavailable in the current group workspace.');
  }
}
