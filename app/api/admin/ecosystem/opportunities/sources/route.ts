import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { sourceWrite } from '@/lib/opportunity-review';
import { listSources, saveSource } from '@/lib/services/opportunity-review';
import { ok, badRequest } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';

export function GET(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async () => ok(await listSources()));
}

export function POST(request: NextRequest) {
  return withPlatformRole(request, 'super_admin', async ({ userId }) => {
    const parsed = sourceWrite.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest(parsed.error.issues[0].message);
    return ok(await saveSource(userId, parsed.data), parsed.data.current ? 200 : 201);
  });
}
