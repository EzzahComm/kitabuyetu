import type { NextRequest } from 'next/server';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { governance } from '@/lib/services/welfare-governance.service';
import { ok } from '@/lib/utils/response';
async function handle(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.request', async (auth) => {
    const response = ok(
      req.method === 'GET' ? await governance.beneficiaries(auth) : await governance.change(auth, await req.json()),
    );
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
export { handle as GET, handle as POST };
