import type { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import { withPlatformRole } from '@/lib/auth/middleware';
import { quotationSchema } from '@/lib/billing/quotation';
import { withAdminDb } from '@/lib/db';
import { insertJob } from '@/lib/jobs/db';
import { issueQuotation } from '@/lib/services/quotation.service';
import { badRequest, notFound, ok } from '@/lib/utils/response';

const requestSchema = z.discriminatedUnion('kind', [
  quotationSchema.extend({ kind: z.literal('quotation') }),
  z.object({ kind: z.literal('invoice'), number: z.string().trim().min(1).max(50) }),
  z.object({ kind: z.literal('receipt'), number: z.string().trim().min(1).max(50) }),
]);

export function POST(req: NextRequest) {
  return withPlatformRole(req, ['super_admin'], async ({ userId }) => {
    const input = requestSchema.parse(await req.json());
    if (input.kind === 'quotation') {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(new Date());
      if (input.validUntil < today) return badRequest('Choose a validity date of today or later.');
      const number = await issueQuotation(input, userId);
      return ok({ number }, 202);
    }
    return withAdminDb(async (db) => {
      const { rows } = await db.query(
        input.kind === 'invoice'
          ? 'SELECT id FROM invoices WHERE invoice_number=$1'
          : 'SELECT id FROM payment_receipts WHERE receipt_number=$1',
        [input.number],
      );
      if (!rows[0]) return notFound('No matching group billing document.');
      const id = rows[0].id;
      await insertJob(
        'billing_document',
        { kind: input.kind, id },
        { priority: 5, dedup_key: input.kind + ':' + id },
        db,
      );
      return ok({ number: input.number }, 202);
    });
  });
}
