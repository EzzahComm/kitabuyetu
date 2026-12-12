import type { NextRequest } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { ok, notFound } from '@/lib/utils/response';
type Params = { params: Promise<{ action: string }> };
import { withPlatformRole } from '@/lib/auth/middleware';
import { reconcileTopup } from '@/lib/communications/topups';
import { analytics, manage } from '@/lib/communications/admin';
import { requireEnabled } from '@/lib/communications/controls';
export async function GET(req: NextRequest, { params }: Params) {
  return withPlatformRole(req, 'super_admin', async () => {
    requireEnabled(process.env.COMMUNICATION_WALLET_ENABLED === 'true');
    return (await params).action === 'overview' ? ok(await withAdminDb(analytics)) : notFound();
  });
}
export async function POST(req: NextRequest, { params }: Params) {
  return withPlatformRole(req, 'super_admin', async (ctx) => {
    requireEnabled(process.env.COMMUNICATION_WALLET_ENABLED === 'true');
    const { action } = await params;
    const input: unknown = await req.json();
    if (action === 'reconcile') return ok(await reconcileTopup(ctx.userId, input));
    return ok(await withAdminDb((db) => manage(db, ctx.userId, action, input)));
  });
}
