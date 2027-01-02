import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { shopAdmin } from '@/lib/services/enterprise-shop';
export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', (ctx) => shopAdmin(req, ctx));
}
export const POST = GET;
