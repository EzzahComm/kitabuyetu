import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { searchQuoteAccounts } from '@/lib/services/billing-document-history.service';
import { ok } from '@/lib/utils/response';

export function GET(req: NextRequest) {
  return withPlatformRole(req, ['super_admin'], async () => {
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 150);
    return ok(q.length < 2 ? [] : await searchQuoteAccounts(q));
  });
}
