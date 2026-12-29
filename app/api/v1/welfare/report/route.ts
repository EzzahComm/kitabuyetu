import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { welfareReport } from '@/lib/services/welfare-report';
import { schemeFilter } from '@/lib/welfare/schemes';
import { ok } from '@/lib/utils/response';
export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.manage', async (auth) =>
    ok(await welfareReport(auth, schemeFilter.parse(req.nextUrl.searchParams.get('schemeId')))),
  );
}
