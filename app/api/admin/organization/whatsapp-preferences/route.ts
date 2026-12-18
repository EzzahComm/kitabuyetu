import type { NextRequest } from 'next/server';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { badRequest, ok } from '@/lib/utils/response';
import { enabled, leadPreferences, preferences } from '@/lib/services/enterprise-whatsapp';

function handle(req: NextRequest, write: boolean) {
  return withOrganizationAccess(req, 'organization.plan.view', async (ctx) => {
    if (!ctx.organizationId) return badRequest('Select an organisation.');
    if (!enabled()) return ok({ settings: null });
    const change = write ? preferences.parse(await req.json()) : undefined;
    return ok({ settings: await leadPreferences(ctx.organizationId, ctx.userId, change) });
  });
}
export function GET(req: NextRequest) {
  return handle(req, false);
}
export function POST(req: NextRequest) {
  return handle(req, true);
}
