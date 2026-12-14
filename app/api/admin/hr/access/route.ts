import { NextRequest } from 'next/server';
import { withHrAccess } from '@/lib/auth/hr';
import { withAdminDb } from '@/lib/db';
import { ok } from '@/lib/utils/response';
import { ValidationError } from '@/lib/utils/errors';
import { z } from 'zod/v3';

export function GET(req: NextRequest) {
  return withHrAccess(
    req,
    async () =>
      ok(
        await withAdminDb(
          async (db) =>
            (
              await db.query(
                `SELECT m.id,concat_ws(' ',m.first_name,m.last_name) AS name,g.member_id IS NOT NULL AS granted
   FROM hr_employees e JOIN members m ON m.id=e.member_id LEFT JOIN hr_reviewer_grants g ON g.member_id=m.id
   WHERE e.employment_status='active' AND m.is_active AND m.platform_role='support' ORDER BY name`,
              )
            ).rows,
        ),
      ),
    { superAdminOnly: true },
  );
}
export function PUT(req: NextRequest) {
  return withHrAccess(
    req,
    async (ctx) => {
      const data = z.object({ id: z.string().uuid(), grant: z.boolean() }).parse(await req.json());
      await withAdminDb(async (db) => {
        if (data.grant) {
          const active = await db.query(
            `SELECT 1 FROM hr_employees e JOIN members m ON m.id=e.member_id
      WHERE m.id=$1 AND m.is_active AND m.platform_role='support' AND e.employment_status='active' FOR SHARE`,
            [data.id],
          );
          if (!active.rowCount) throw new ValidationError('Select an active linked staff account.');
          await db.query('INSERT INTO hr_reviewer_grants(member_id,granted_by) VALUES($1,$2) ON CONFLICT DO NOTHING', [
            data.id,
            ctx.userId,
          ]);
        } else await db.query('DELETE FROM hr_reviewer_grants WHERE member_id=$1', [data.id]);
        await db.query("INSERT INTO audit_logs(actor_id,action,resource_type,resource_id) VALUES($1,$2,'member',$3)", [
          ctx.userId,
          data.grant ? 'hr_access.grant' : 'hr_access.revoke',
          data.id,
        ]);
      });
      return ok({ saved: true });
    },
    { superAdminOnly: true },
  );
}
