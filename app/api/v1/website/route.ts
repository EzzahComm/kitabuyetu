import type { NextRequest } from 'next/server';
import { withAuth } from '@/lib/auth/middleware';
import { badRequest, ok } from '@/lib/utils/response';
import { groupWebsiteChange } from '@/lib/group-website';
import { groupWebsite } from '@/lib/services/group-websites';

export function GET(req: NextRequest) {
  return withAuth(req, async (auth) => ok(await groupWebsite(auth)));
}
export function POST(req: NextRequest) {
  return withAuth(req, async (auth) => {
    const input = groupWebsiteChange.safeParse(await req.json().catch(() => null));
    if (!input.success) return badRequest('Check the website fields and try again.');
    return ok(await groupWebsite(auth, input.data));
  });
}
