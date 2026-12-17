import type { NextRequest } from 'next/server';
import { withAdminDb } from '@/lib/db';
import { ok, notFound } from '@/lib/utils/response';
type Params = { params: Promise<{ action: string }> };
import { withAuth } from '@/lib/auth/middleware';
import { overview, budget, preferences, statementPage, recipientPage } from '@/lib/communications/wallet';
import { quote, reserve, saveDraft } from '@/lib/communications/quotes';
import { cancel } from '@/lib/communications/worker';
import { startTopup } from '@/lib/communications/topups';
import { z } from 'zod/v3';

export async function GET(req: NextRequest, { params }: Params) {
  return withAuth(req, async (ctx) => {
    switch ((await params).action) {
      case 'preferences':
        return ok(await withAdminDb((db) => preferences(db, ctx)));
      case 'statement':
        return ok(await withAdminDb((db) => statementPage(db, ctx, req.nextUrl.searchParams)));
      case 'wallet':
        return ok(await withAdminDb((db) => overview(db, ctx)));
      default:
        return notFound();
    }
  });
}
export async function POST(req: NextRequest, { params }: Params) {
  return withAuth(req, async (ctx) => {
    const body: unknown = await req.json();
    switch ((await params).action) {
      case 'preferences':
        return ok(await withAdminDb((db) => preferences(db, ctx, body)));
      case 'budget':
        return ok(await withAdminDb((db) => budget(db, ctx, body)));
      case 'recipients':
        return ok(await withAdminDb((db) => recipientPage(db, ctx, body)));
      case 'draft':
        return ok(await withAdminDb((db) => saveDraft(db, ctx, body)));
      case 'quote':
        return ok(await withAdminDb((db) => quote(db, ctx, body)));
      case 'confirm':
        return ok(await withAdminDb((db) => reserve(db, ctx, body)));
      case 'cancel':
        return ok(
          await withAdminDb((db) => cancel(db, ctx, z.object({ quoteId: z.string().uuid() }).parse(body).quoteId)),
        );
      case 'topups':
        return ok(await startTopup(ctx, body));
      default:
        return notFound();
    }
  });
}
