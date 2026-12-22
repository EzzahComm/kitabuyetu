import type { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { ok } from '@/lib/utils/response';
import { readClubOverview } from '@/lib/services/club-overview.service';

export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  return withPermission(req, 'meetings.manage', async (auth) => ok(await readClubOverview(auth)));
}
