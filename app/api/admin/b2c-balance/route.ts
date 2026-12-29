import type { NextRequest } from 'next/server';
import { withSuperAdminRole } from '@/lib/auth/middleware';
import { getFloat, requestFloat } from '@/lib/services/admin-b2c-balance.service';
import { errorResponse, ok } from '@/lib/utils/response';

const unavailable = () =>
  errorResponse(
    'Unable to verify the Safaricom balance. Check the B2C configuration or try again later.',
    'BALANCE_UNAVAILABLE',
    503,
  );

export function GET(req: NextRequest) {
  return withSuperAdminRole(req, async () => {
    try {
      const res = ok(await getFloat());
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    } catch {
      return unavailable();
    }
  });
}

export function POST(req: NextRequest) {
  return withSuperAdminRole(req, async () => {
    try {
      if (!(await requestFloat()))
        return errorResponse('Wait 30 seconds between balance requests.', 'RATE_LIMITED', 429);
      return ok({ accepted: true }, 202);
    } catch {
      return unavailable();
    }
  });
}
