import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { operations } from '@/lib/services/enterprise-operations';
import { ok, badRequest } from '@/lib/utils/response';

export function GET(req: NextRequest) {
  return withPlatformRole(req, 'super_admin', async ({ userId, platformRole }) => {
    const days = req.nextUrl.searchParams.get('days') ?? '30';
    if (!['7', '30', '90'].includes(days)) return badRequest('Choose 7, 30 or 90 days');
    const snapshot = await operations(userId, platformRole, Number(days));
    if (!snapshot) return Response.json({ error: 'Access denied' }, { status: 403 });
    const response = ok(snapshot);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
