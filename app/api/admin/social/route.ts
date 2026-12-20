import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import { decision, review } from '@/lib/services/social-editorial';
import { ok, badRequest } from '@/lib/utils/response';
async function active(userId: string, role: string) {
  return withAdminDb(
    async (db) =>
      (await db.query('SELECT 1 FROM members WHERE id=$1 AND platform_role=$2 AND is_active', [userId, role])).rowCount,
  );
}
export function GET(req: NextRequest) {
  return withPlatformRole(req, 'super_admin', async ({ userId, platformRole }) => {
    if (!(await active(userId, platformRole))) return badRequest('Sign in again');
    if (process.env.KY_SOCIAL_ENABLED !== 'true') return badRequest('Editorial automation is disabled');
    const rows = await withAdminDb(
      async (db) =>
        (
          await db.query(
            "SELECT id,channel,version,copy,resource,media,state,editor FROM social_drafts WHERE state IN ('review','approved','sending') ORDER BY created_at DESC",
          )
        ).rows,
    );
    return ok({ rows, handoff: process.env.KY_SOCIAL_HANDOFF_ENABLED === 'true' });
  });
}
export function POST(req: NextRequest) {
  return withPlatformRole(req, 'super_admin', async ({ userId, platformRole }) => {
    if (!(await active(userId, platformRole))) return badRequest('Sign in again');
    if (process.env.KY_SOCIAL_ENABLED !== 'true') return badRequest('Editorial automation is disabled');
    const input = decision.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Check caption and Sanity media URL');
    try {
      const result = await review(input.data, userId);
      return result ? ok(result) : badRequest('Refresh the draft and check reviewer, media and delivery requirements');
    } catch {
      return badRequest('Could not verify this revision. Check the published source and refresh.');
    }
  });
}
