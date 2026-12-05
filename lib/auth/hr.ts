import { NextRequest } from 'next/server';
import { withBackofficeAuth, type BackofficeContext } from './middleware';
import { withAdminDb } from '@/lib/db';
import { ForbiddenError } from '@/lib/utils/errors';

export function withHrAccess(req: NextRequest, handler: (ctx: BackofficeContext) => Promise<Response>) {
  return withBackofficeAuth(req, async (ctx) => {
    if (ctx.platformRole !== 'super_admin') {
      if (ctx.platformRole !== 'support') throw new ForbiddenError();
      const grant = await withAdminDb((db) =>
        db.query(
          `SELECT 1 FROM hr_reviewer_grants g JOIN hr_employees e USING(member_id)
         JOIN members m ON m.id=g.member_id WHERE g.member_id=$1 AND e.employment_status='active'
         AND m.is_active AND m.platform_role='support'`,
          [ctx.userId],
        ),
      );
      if (!grant.rowCount) throw new ForbiddenError();
    }
    return handler(ctx);
  });
}
