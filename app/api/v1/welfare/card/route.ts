import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { ok } from '@/lib/utils/response';
import { issueCard, checkCard } from '@/lib/services/welfare-self-service';
export function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => ok(await issueCard(auth)));
}
export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.manage', async (auth) =>
    ok(await checkCard(auth, z.string().uuid().parse(req.nextUrl.searchParams.get('token')))),
  );
}
