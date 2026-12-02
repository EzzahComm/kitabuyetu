import type { NextRequest } from 'next/server';
import { withPlatformRole } from '@/lib/auth/middleware';
import { documentHistory } from '@/lib/billing/history-route';

function handle(req: NextRequest) {
  return withPlatformRole(req, ['super_admin'], async () => {
    return documentHistory(req, { kind: 'admin' });
  });
}
export { handle as GET, handle as POST };
