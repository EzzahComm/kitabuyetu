import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { governance } from '@/lib/services/welfare-governance.service';
import { ok } from '@/lib/utils/response';
export async function GET(req: NextRequest) {
  const all = req.nextUrl.searchParams.get('all') === 'true';
  return withWelfareAccess(req, all ? 'welfare.manage' : 'welfare.view', async (auth) => {
    const response = ok(
      await governance.accounts(auth, z.string().uuid().parse(req.nextUrl.searchParams.get('schemeId')), all),
    );
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
