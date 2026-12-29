import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withWelfareAccess } from '@/lib/auth/welfare-access';
import { ok } from '@/lib/utils/response';
import { policyHistory, revisePolicy } from '@/lib/services/welfare-self-service';
export function GET(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.view', async (auth) =>
    ok(await policyHistory(auth, z.string().uuid().parse(req.nextUrl.searchParams.get('scheme')))),
  );
}
export function POST(req: NextRequest) {
  return withWelfareAccess(req, 'welfare.manage', async (auth) => {
    const data = z
      .object({
        scheme: z.string().uuid(),
        version: z.number().int().positive(),
        text: z.string().trim().min(1).max(4000),
      })
      .strict()
      .parse(await req.json());
    return ok(await revisePolicy(auth, data.scheme, data.version, data.text));
  });
}
