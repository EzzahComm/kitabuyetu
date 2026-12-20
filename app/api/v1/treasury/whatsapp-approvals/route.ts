import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withAuth } from '@/lib/auth/middleware';
import { ok } from '@/lib/utils/response';
import { pendingWhatsAppPayments, prepareWhatsAppPayment } from '@/lib/services/whatsapp-payment-approvals.service';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return withAuth(req, async (auth) => {
    const response = ok(await pendingWhatsAppPayments(auth));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}

export function POST(req: NextRequest) {
  return withAuth(req, async (auth) => {
    const { id } = z
      .object({ id: z.string().uuid() })
      .strict()
      .parse(await req.json());
    const response = ok(await prepareWhatsAppPayment(auth, id));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  });
}
