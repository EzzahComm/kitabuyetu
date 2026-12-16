export const dynamic = 'force-dynamic';
import { NextRequest } from 'next/server';
import { withPermission } from '@/lib/auth/middleware';
import { billingService } from '@/lib/services/billing.service';
import { RecordManualPaymentSchema, SmsTopupSchema } from '@/lib/validators/billing.schema';
import { ok, created } from '@/lib/utils/response';
import { ValidationError } from '@/lib/utils/errors';

export async function GET(req: NextRequest): Promise<Response> {
  return withPermission(req, 'billing.manage', async (auth) => {
    const page = Number(req.nextUrl.searchParams.get('page') ?? '0');
    if (!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(page * 20)) {
      throw new ValidationError('Invalid payment history page');
    }
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };
    return ok(await billingService.listReminderPayments(ctx, page));
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  return withPermission(req, 'billing.manage', async (auth) => {
    const body = await req.json();
    const ctx = { userId: auth.userId, groupId: auth.groupId, role: auth.role };

    if (body.type === 'sms_topup') {
      const input = SmsTopupSchema.parse(body);
      await billingService.addSmsCredits(ctx, input.amount);
      return ok({ message: 'SMS credits added successfully' });
    }

    const input = RecordManualPaymentSchema.parse(body);
    return created(await billingService.recordPayment(ctx, input));
  });
}
