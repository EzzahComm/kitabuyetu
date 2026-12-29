import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { memberStatement } from '@/lib/services/welfare-operations.service';
import { schemeFilter } from '@/lib/welfare/schemes';
import { ok } from '@/lib/utils/response';
export async function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) => {
    const response = ok(
      await memberStatement(auth, schemeFilter.optional().parse(req.nextUrl.searchParams.get('schemeId') ?? undefined)),
    );
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
