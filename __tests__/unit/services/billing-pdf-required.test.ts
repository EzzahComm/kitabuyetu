import { sendTemplatedEmail } from '@/lib/services/email.service';
import { sendEmailWithFallback } from '@/lib/email/provider';

jest.mock('@/lib/email/provider', () => ({ sendEmailWithFallback: jest.fn() }));

it.each(['quotation', 'invoice', 'payment_receipt'])('blocks %s delivery without a PDF', async (templateKey) => {
  const email = { templateKey, to: 'billing@example.test', vars: {} };
  for (const attachments of [
    undefined,
    [{ filename: 'example.pdf', content: Buffer.from('not a PDF'), contentType: 'application/pdf' }],
  ]) {
    await expect(sendTemplatedEmail({ ...email, attachments })).resolves.toMatchObject({ success: false });
  }
  expect(sendEmailWithFallback).not.toHaveBeenCalled();
});
