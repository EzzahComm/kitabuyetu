import { reserveHappyDollar } from '@/lib/services/happy-dollar.service';
import { initiateSTKPush } from '@/lib/services/mpesa-stk.service';
import { assertEntitlement } from '@/lib/auth/subscription-gate';
import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withPermission } from '@/lib/auth/middleware';
import { assertGroupModule } from '@/lib/auth/workspace-gate';
import { duesBook, updateDues } from '@/lib/services/dues.service';
import { duesAction } from '@/lib/validators/dues.schema';
import { ok } from '@/lib/utils/response';
export function GET(req: NextRequest) {
  return withPermission(req, 'accounting.manage', async (auth) => {
    await assertGroupModule(auth, 'savings');
    const member = z.string().uuid().nullable().parse(req.nextUrl.searchParams.get('membershipId'));
    return ok(await duesBook(auth, member ?? undefined));
  });
}
export function POST(req: NextRequest) {
  return withPermission(req, 'accounting.manage', async (auth) => {
    await assertGroupModule(auth, 'savings');
    const body = await req.json();
    if (body?.action === 'happyPrompt') {
      await assertEntitlement(auth, 'kitabu_yetu');
      const input = z
        .object({
          action: z.literal('happyPrompt'),
          invoiceId: z.string().uuid(),
          expectedAmount: z.string().regex(/^\d{1,12}(?:\.00)?$/),
        })
        .strict()
        .parse(body);
      const payer = await reserveHappyDollar(auth, input.invoiceId, input.expectedAmount);
      await initiateSTKPush({
        ...payer,
        groupId: auth.groupId,
        initiatedBy: auth.userId,
        happyInvoiceId: input.invoiceId,
        purpose: 'happy_dollar',
        accountReference: 'HAPPYDOLLAR',
        description: 'Happy Dollar',
      });
      return ok({ count: 1 });
    }
    return ok(await updateDues(auth, duesAction.parse(body)));
  });
}
