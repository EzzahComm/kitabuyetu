import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { queueQuery, reviewWrite } from '@/lib/opportunity-review';
import { listImports, reviewImport } from '@/lib/services/opportunity-review';
import { ok, badRequest } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';

export function GET(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async () => {
    const parsed = queueQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) return badRequest('Invalid queue filter.');
    return ok(await listImports(parsed.data));
  });
}

export function POST(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async ({ userId }) => {
    const parsed = reviewWrite.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest(parsed.error.issues[0].message);
    return ok(await reviewImport(userId, parsed.data), parsed.data.action === 'stage' ? 201 : 200);
  });
}
