import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { editWebsite } from '@/lib/services/website-content';
export function GET(req: NextRequest) {
  return withSuperAdminRole(req, (ctx) => editWebsite(req, ctx.userId));
}
export const POST = GET;
