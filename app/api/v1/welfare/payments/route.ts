import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { withDb } from '@/lib/db';
import { ok } from '@/lib/utils/response';
import { paymentAttempts } from '@/lib/services/welfare-pilot';
import { reviewFilters } from '@/lib/welfare/payments';

export function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const requested = params.get('filter') ?? 'mine';
  return withWelfareAccess(req, requested === 'mine' ? 'welfare.request' : 'welfare.manage', async (auth) => {
    const filter = z.enum(['mine', ...reviewFilters]).parse(requested);
    const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(1000000)
      .parse(params.get('page') ?? 1);
    return ok(await withDb(auth, (db) => paymentAttempts(db, auth, filter, page)));
  });
}
