import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { withAdminDb } from '@/lib/db';
import { commercialSnapshot } from '@/lib/services/commercial-snapshot';
import { ok } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  return withPlatformRole(req, ['super_admin'], async () => {
    const response = ok(await withAdminDb(commercialSnapshot));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
