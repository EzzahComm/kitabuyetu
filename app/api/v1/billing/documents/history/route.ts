import type { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { documentHistory } from '@/lib/billing/history-route';

function handle(req: NextRequest) {
  return withPermission(req, 'billing.manage', async (ctx) => {
    return documentHistory(req, { kind: 'group', id: ctx.groupId });
  });
}
export { handle as GET, handle as POST };
