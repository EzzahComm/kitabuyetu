import type { NextRequest } from 'next/server';
import { withBackofficeAuth, type BackofficeContext } from './middleware';
import { withAdminDb } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';

export function withHrAccess(
  req: NextRequest,
  handler: (ctx: BackofficeContext) => Promise<Response>,
  { superAdminOnly = false } = {},
) {
  return withBackofficeAuth(req, async (ctx) => {
    const role = ctx.platformRole;
    if (role !== 'super_admin' && (role !== 'support' || superAdminOnly)) throw new ForbiddenError();
    const access = await withAdminDb((db) =>
      db.query(
        `SELECT 1 FROM members m
         WHERE m.id=$1 AND m.is_active AND m.platform_role=$2
         AND ($2 = 'super_admin' OR EXISTS (
           SELECT 1 FROM hr_reviewer_grants g JOIN hr_employees e USING(member_id)
           WHERE g.member_id=m.id AND e.employment_status='active'
         ))`,
        [ctx.userId, role],
      ),
    );
    if (!access.rowCount) throw new ForbiddenError();
    return handler(ctx);
  });
}
