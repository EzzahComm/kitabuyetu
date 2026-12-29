import { givingReport } from '@/lib/utils/giving-report';
import { givingSections, exportData } from '@/lib/utils/giving-export';
import { giftRequest, recordGift } from '@/lib/services/happy-dollar.service';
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
    const params = req.nextUrl.searchParams;
    if (params.get('format') === 'giving-pdf') {
      const category = z
        .string()
        .max(80)
        .parse(params.get('category') ?? '');
      const type = z.enum(['', 'Member', 'Non-member']).parse(params.get('type') ?? '');
      const year = z
        .string()
        .regex(/^([0-9]{4}–[0-9]{4})?$/)
        .parse(params.get('year') ?? '');
      const month = z
        .string()
        .regex(/^([0-9]{4}-(0[1-9]|1[0-2]))?$/)
        .parse(params.get('month') ?? '');
      const book = await duesBook(auth);
      if (!book.rotary) return Response.json({ error: 'Rotary reports unavailable' }, { status: 404 });
      const names = new Map(book.members.map((m) => [m.id, m.name]));
      const filters = [category, type, year, month];
      const report = givingReport(book.rotary.gifts, names, ...filters);
      const { givingPdf } = await import('@/components/pdf/giving-report');
      const buffer = await givingPdf(exportData(book.group, filters, givingSections(report)));
      return new Response(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="giving-pledges.pdf"',
          'Cache-Control': 'private, no-store',
        },
      });
    }
    const member = z.string().uuid().nullable().parse(req.nextUrl.searchParams.get('membershipId'));
    return ok(await duesBook(auth, member ?? undefined));
  });
}
export function POST(req: NextRequest) {
  return withPermission(req, 'accounting.manage', async (auth) => {
    await assertGroupModule(auth, 'savings');
    const body = await req.json();
    if (body?.action === 'withdraw') {
      await recordGift(
        auth,
        z
          .object({ action: z.literal('withdraw'), id: z.string().uuid() })
          .strict()
          .parse(body),
      );
      return ok({ count: 1 });
    }
    if (body?.action === 'give') {
      const input = giftRequest.parse(body);
      if (input.method === 'mpesa') await assertEntitlement(auth, 'kitabu_yetu');
      const payer = await recordGift(auth, input);
      if (payer)
        await initiateSTKPush({
          ...payer,
          groupId: auth.groupId,
          initiatedBy: auth.userId,
          purpose: input.category === 'Happy Dollar' ? 'happy_dollar' : 'rotary_gift',
          accountReference: input.category === 'Happy Dollar' ? 'HAPPYDOLLAR' : 'CLUBGIFT',
          description: input.category === 'Happy Dollar' ? 'Happy Dollar' : 'Club gift',
        });
      return ok({ count: 1 });
    }
    return ok(await updateDues(auth, duesAction.parse(body)));
  });
}
