import type { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { ok } from '@/lib/utils/response';
import { ClubAction, clubOverview, updateClub } from '@/lib/services/club-service';

export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) {
  return withPermission(req, 'meetings.manage', async (auth) => ok(await clubOverview(auth)));
}
export function POST(req: NextRequest) {
  return withPermission(req, 'meetings.manage', async (auth) =>
    ok(await updateClub(auth, ClubAction.parse(await req.json()))),
  );
}
