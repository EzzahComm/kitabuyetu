import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { issueQuotation, sendQuotationEmail } from '@/lib/services/quotation.service';
import { sendTemplatedEmail } from '@/lib/services/email.service';
import { billingAttachment } from '@/components/pdf/billing-document';

jest.mock('@/components/pdf/billing-document', () => ({
  ...jest.requireActual('@/components/pdf/billing-document'),
  billingAttachment: jest.fn(async () => ({
    filename: 'Quotation-test.pdf',
    content: Buffer.from('%PDF-test'),
    contentType: 'application/pdf',
  })),
}));
jest.mock('@/lib/services/email.service', () => ({
  sendTemplatedEmail: jest.fn().mockResolvedValue({ success: true }),
}));

it('issues and queues a quotation once, then emails its saved terms and calculated amounts', async () => {
  await resetDatabase();
  try {
    const { officerId } = await createTestGroup();
    const draft = {
      id: crypto.randomUUID(),
      client: 'Example client',
      email: 'quote@example.test',
      validUntil: '2027-04-30',
      terms: 'Annual renewal',
      items: [{ description: 'Setup', plan: 'One-off', quantity: 2, unitPrice: '8500.25' }],
    };
    const [first, retry] = await Promise.all([issueQuotation(draft, officerId), issueQuotation(draft, officerId)]);
    expect(retry).toEqual(first);
    await expect(issueQuotation({ ...draft, email: 'other@example.test' }, officerId)).rejects.toThrow(/already/);
    expect(
      await rawQuery("SELECT id FROM job_queue WHERE type='billing_document' AND payload->>'id'=$1", [draft.id]),
    ).toHaveLength(1);
    await sendQuotationEmail(draft.id);
    expect(billingAttachment).toHaveBeenCalledWith(
      expect.objectContaining({
        number: first,
        client: draft.client,
        notes: draft.terms,
        totals: [['Total (before tax)', 17000.5]],
      }),
    );
    expect(sendTemplatedEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: draft.email,
        attachments: [expect.objectContaining({ contentType: 'application/pdf' })],
      }),
    );
  } finally {
    await resetDatabase();
  }
});
