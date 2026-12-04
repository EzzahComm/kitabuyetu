import type { NextRequest } from 'next/server';
import { withOneOf } from '@/lib/auth/middleware';
import { WorkspaceModuleListSchema } from '@/lib/groups/workspace.schema';
import { type WorkspaceModules } from '@/lib/groups/workspace';
import { withAdminDb } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';
import { ok } from '@/lib/utils/response';

export async function PATCH(req: NextRequest) {
  return withOneOf(req, ['chairperson'], async ({ groupId, userId }) => {
    const additions = WorkspaceModuleListSchema.parse(await req.json());
    const workspaceModules = await withAdminDb(async (db) => {
      const {
        rows: [group],
      } = await db.query<{ workspace_modules: WorkspaceModules }>(
        `SELECT g.workspace_modules FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE g.id = $1 AND gm.member_id = $2 AND gm.status = 'active'
           AND gm.role = 'chairperson'
         FOR UPDATE OF g, gm`,
        [groupId, userId],
      );
      if (!group) throw new ForbiddenError('An active chairperson must manage workspace modules.');

      const current = group.workspace_modules;
      if (current === null || additions.every((module) => current.includes(module))) return current;
      const next = Array.from(new Set([...current, ...additions]));
      await db.query('UPDATE groups SET workspace_modules = $2 WHERE id = $1', [groupId, next]);
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, 'workspace.enable', 'group', $1, $3, $4)`,
        [groupId, userId, JSON.stringify({ modules: current }), JSON.stringify({ modules: next })],
      );
      return next;
    });
    return ok({ workspaceModules });
  });
}
