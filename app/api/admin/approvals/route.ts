import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { financeReviews, reviewSchema } from '@/lib/services/finance-reviews';
import { ok, notFound } from '@/lib/utils/response';

export function GET(req: NextRequest) {
  return withSuperAdminRole(req, async ({ userId }) => {
    if (process.env.FINANCE_REVIEW_PILOT !== 'enabled') return notFound('Finance pilot is disabled.');
    const response = ok(await financeReviews(userId));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
export function POST(req: NextRequest) {
  return withSuperAdminRole(req, async ({ userId }) => {
    if (process.env.FINANCE_REVIEW_PILOT !== 'enabled') return notFound('Finance pilot is disabled.');
    await financeReviews(userId, reviewSchema.parse(await req.json().catch(() => null)));
    return ok({ recorded: true });
  });
}
