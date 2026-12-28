import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withAuth } from '@/lib/auth/middleware';
import { memberPhoneVerification } from '@/lib/auth/member-phone-verification';
import { ok } from '@/lib/utils/response';

export const dynamic = 'force-dynamic';
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send') }).strict(),
  z.object({ action: z.literal('verify'), code: z.string().regex(/^\d{6}$/) }).strict(),
]);

export function GET(req: NextRequest) {
  return withAuth(req, async (auth) => ok(await memberPhoneVerification(auth, { action: 'status' })));
}

export function POST(req: NextRequest) {
  return withAuth(req, async (auth) => {
    const input = schema.parse(await req.json().catch(() => null));
    return ok(await memberPhoneVerification(auth, input));
  });
}
