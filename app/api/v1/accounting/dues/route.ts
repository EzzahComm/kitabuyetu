import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withPermission } from '@/lib/auth/middleware';
import { assertGroupModule } from '@/lib/auth/workspace-gate';
import { duesBook, updateDues } from '@/lib/services/dues.service';
import { duesAction } from '@/lib/validators/dues.schema';
import { ok } from '@/lib/utils/response';
export function GET(req: NextRequest) {
  return withPermission(req, 'accounting.manage', async (auth) => {
    await assertGroupModule(auth, 'savings');
    const member = z.string().uuid().nullable().parse(req.nextUrl.searchParams.get('membershipId'));
    return ok(await duesBook(auth, member ?? undefined));
  });
}
export function POST(req: NextRequest) {
  return withPermission(req, 'accounting.manage', async (auth) => {
    await assertGroupModule(auth, 'savings');
    return ok(await updateDues(auth, duesAction.parse(await req.json())));
  });
}
