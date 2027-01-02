import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { shopAdmin } from '@/lib/services/enterprise-shop';
import { context, type RouteParams } from '@/lib/services/enterprise-site-context';
export function GET(req: NextRequest, params: RouteParams) {
  return withSuperAdminRole(req, async (auth) => shopAdmin(req, await context(auth, params)));
}
export const POST = GET;
