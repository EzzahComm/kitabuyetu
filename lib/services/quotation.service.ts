import { withAdminDb } from '@/lib/db';
import { insertJob } from '@/lib/jobs/db';
import { billingAttachment, dateLabel, money } from '@/components/pdf/billing-document';
import type { QuotationInput } from '@/lib/billing/quotation';
import { ValidationError } from '@/lib/utils/errors';
import { sendTemplatedEmail } from './email.service';

export async function issueQuotation(input: QuotationInput, actorId: string) {
  return withAdminDb(async (db) => {
    const result = await db.query(
      `INSERT INTO billing_quotations (id, details, created_by,group_id,organization_id) VALUES ($1, $2, $3,$4,$5)
       ON CONFLICT (id) DO NOTHING RETURNING quotation_number`,
      [
        input.id,
        input,
        actorId,
        input.account?.kind === 'group' ? input.account.id : null,
        input.account?.kind === 'organization' ? input.account.id : null,
      ],
    );
    if (!result.rowCount) {
      const existing = await db.query(
        'SELECT quotation_number FROM billing_quotations WHERE id=$1 AND details=$2::jsonb AND created_by=$3',
        [input.id, input, actorId],
      );
      if (!existing.rowCount) throw new ValidationError('This quotation reference has already been used.');
      return existing.rows[0].quotation_number as string;
    }
    await insertJob('billing_document', { kind: 'quotation', id: input.id }, { priority: 5 }, db);
    return result.rows[0].quotation_number as string;
  });
}

export async function sendQuotationEmail(id: string, copyId?: string) {
  const { rows } = await withAdminDb((db) => db.query('SELECT * FROM billing_quotations WHERE id=$1', [id]));
  if (!rows[0]) throw new Error('Quotation not found');
  const { details, issued_at, quotation_number } = rows[0];
  const draft: QuotationInput = details;
  let totalCents = 0;
  const items = draft.items.map((line) => {
    const cents = Math.round(Number(line.unitPrice) * 100) * line.quantity;
    totalCents += cents;
    return {
      description: line.description,
      plan: line.plan,
      quantity: String(line.quantity),
      rate: Number(line.unitPrice),
      amount: cents / 100,
    };
  });
  const validUntil = dateLabel(draft.validUntil);
  const attachment = await billingAttachment({
    kind: 'Quotation',
    number: quotation_number,
    client: draft.client,
    metadata: [
      ['Issue date', dateLabel(issued_at)],
      ['Valid through', validUntil],
    ],
    items,
    totals: [['Total (before tax)', totalCents / 100]],
    notes: draft.terms,
    instructions: 'Payment instructions will accompany the invoice.',
  });
  return sendTemplatedEmail({
    templateKey: 'quotation',
    to: draft.email,
    referenceType: copyId ? 'quotation_copy' : 'quotation',
    referenceId: copyId ?? id,
    vars: {
      quotationNumber: quotation_number,
      recipientName: draft.client.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
      serviceSummary: 'the products and services in the attached PDF',
      quotedTotal: money(totalCents / 100),
      validUntil,
    },
    attachments: [attachment],
  });
}
