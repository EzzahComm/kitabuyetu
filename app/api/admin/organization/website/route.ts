import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { editWebsite } from '@/lib/services/website-content';
export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', (ctx) => editWebsite(req, ctx.userId, ctx));
}
export const POST = GET;
