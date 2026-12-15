import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { ok, badRequest } from '@/lib/utils/response';
import { changeDomain, domainSettings } from '@/lib/services/enterprise-domains';

const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('request'), hostname: z.string().max(230) }),
  z.strictObject({ action: z.literal('verify'), id: z.uuid() }),
  z.strictObject({ action: z.literal('remove'), id: z.uuid() }),
]);
export function GET(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => ok(await domainSettings(ctx)));
}
export function POST(req: NextRequest) {
  return withOrganizationAccess(req, 'organization.branding.manage', async (ctx) => {
    const input = action.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Invalid domain request.');
    return ok(await changeDomain(ctx, input.data));
  });
}
