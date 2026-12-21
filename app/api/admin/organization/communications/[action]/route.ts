import type { NextRequest } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { ok, notFound, errorResponse } from '@/lib/utils/response';
type Params = { params: Promise<{ action: string }> };
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { overview, budget, sponsor, wallet, audit, statementPage } from '@/lib/communications/wallet';
import { startTopup } from '@/lib/communications/topups';
import { z } from 'zod/v3';
export async function GET(req: NextRequest, { params }: Params) {
  return withOrganizationAccess(req, 'organization.wallet.view', async (ctx) =>
    !ctx.organizationId
      ? errorResponse('Select an organization first', 'ORGANIZATION_REQUIRED', 400)
      : (await params).action === 'statement'
        ? ok(await withAdminDb((db) => statementPage(db, ctx, req.nextUrl.searchParams)))
        : (await params).action === 'wallet'
          ? ok(await withAdminDb((db) => overview(db, ctx)))
          : notFound(),
  );
}
export async function POST(req: NextRequest, { params }: Params) {
  return withOrganizationAccess(req, 'organization.programs.manage', async (ctx) => {
    if (!ctx.organizationId) return errorResponse('Select an organization first', 'ORGANIZATION_REQUIRED', 400);
    const body: unknown = await req.json();
    switch ((await params).action) {
      case 'budget':
        return ok(await withAdminDb((db) => budget(db, ctx, body)));
      case 'sponsors':
        return ok(await withAdminDb((db) => sponsor(db, ctx, body)));
      case 'revoke':
        return withAdminDb(async (db) => {
          const { id } = z.object({ id: z.string().uuid() }).parse(body);
          const w = await wallet(db, ctx, 'budget', true);
          const changed = await db.query(
            'update communications.sponsorships set revoked_at=now() where wallet_id=$1 and id=$2 and revoked_at is null',
            [w.id, id],
          );
          if (!changed.rowCount) return notFound();
          await audit(db, ctx.userId, 'revoke', id);
          return ok({ id });
        });
      case 'topups':
        return ok(await startTopup(ctx, body));
      default:
        return notFound();
    }
  });
}
