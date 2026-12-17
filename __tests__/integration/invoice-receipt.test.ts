import { randomUUID } from 'node:crypto';
import { recordInvoiceReceipt } from '@/lib/billing/record-invoice-receipt';
import { withAdminDb } from '@/lib/db';
import { handleReversalResult } from '@/lib/services/mpesa-callbacks.service';
import { processRecurringInvoices } from '@/lib/services/billing-email.service';
import { handleC2BConfirmation, validateC2BAccount } from '@/lib/services/mpesa-c2b.service';
import { handleSTKCallback } from '@/lib/services/mpesa-stk.service';
import { createTestGroup } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';

jest.mock('@/lib/redis', () => ({
  cacheMpesaStatus: jest.fn().mockResolvedValue(undefined),
  acquireStkLock: jest.fn().mockResolvedValue(true),
  releaseStkLock: jest.fn().mockResolvedValue(undefined),
}));

beforeEach(resetDatabase);
afterAll(resetDatabase);

async function fixture() {
  const { groupId, officerId } = await createTestGroup();
  const invoiceNumber = 'INV-2026-654321';
  const [{ id: invoiceId }] = await rawQuery<{ id: string }>(
    `WITH account AS (
       INSERT INTO billing_accounts(group_id) VALUES ($1)
       ON CONFLICT(group_id) DO UPDATE SET group_id=excluded.group_id RETURNING id
     )
     INSERT INTO invoices(group_id,billing_account_id,invoice_number,due_date,subtotal,total_amount)
     SELECT $1,id,$2,current_date,100,100 FROM account RETURNING id`,
    [groupId, invoiceNumber],
  );

  const balance = () =>
    rawQuery(
      `SELECT paid_amount,status,
       (SELECT count(*)::int FROM payment_receipts r JOIN job_queue j
        ON j.payload->>'id'=r.id::text AND j.type='billing_document' WHERE r.invoice_id=i.id) AS documents
     FROM invoices i WHERE id=$1`,
      [invoiceId],
    );
  return { groupId, officerId, invoiceId, invoiceNumber, balance };
}

it('rejects receipt collisions and cross-group invoice credits', async () => {
  const { groupId, invoiceId, invoiceNumber, balance } = await fixture();
  const reference = randomUUID();
  await withAdminDb((db) => recordInvoiceReceipt(db, { groupId, invoiceId }, reference, 40.25));
  await expect(
    withAdminDb((db) => recordInvoiceReceipt(db, { groupId, invoiceNumber }, reference, 40.25)),
  ).rejects.toMatchObject({ code: '23505' });
  await expect(
    withAdminDb((db) => recordInvoiceReceipt(db, { groupId: randomUUID(), invoiceId }, randomUUID(), 59.75)),
  ).rejects.toThrow('Invoice not found');
  expect(await balance()).toEqual([{ paid_amount: '40.25', status: 'pending', documents: 1 }]);
  await withAdminDb((db) => recordInvoiceReceipt(db, { groupId, invoiceNumber }, randomUUID(), 59.75));
  expect(await balance()).toEqual([{ paid_amount: '100.00', status: 'completed', documents: 2 }]);
});

function payBill(TransID: string, BillRefNumber: string, MSISDN: string) {
  return handleC2BConfirmation(
    {
      TransactionType: 'Pay Bill',
      TransID,
      TransTime: '20261215120000',
      TransAmount: '60.00',
      BusinessShortCode: '174379',
      BillRefNumber,
      MSISDN,
    },
    '0.0.0.0',
    { skipIpCheck: true },
  );
}

function reversal(originator: string, receipt: string, code = 0) {
  return handleReversalResult(
    {
      Result: {
        ResultCode: code,
        OriginatorConversationID: originator,
        ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: receipt }] },
      },
    },
    '0.0.0.0',
  );
}

it('settles a partial STK payment with PayBill and ignores duplicate callbacks', async () => {
  const { groupId, officerId, invoiceId, invoiceNumber, balance } = await fixture();
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [officerId]);
  const checkout = 'ws_CO_invoice';
  await rawQuery(
    `INSERT INTO mpesa_stk_requests(group_id,checkout_request_id,merchant_request_id,phone,amount,account_reference,description,purpose,status,invoice_id)
 VALUES ($1,$2,'merchant',$3,40,$4,'Invoice','registration','pending',$5)`,
    [groupId, checkout, phone, invoiceNumber.slice(0, 12), invoiceId],
  );
  await rawQuery(
    `INSERT INTO payments(group_id,amount,payment_method,status,mpesa_checkout_request_id,mpesa_phone,channel,invoice_id)
 VALUES ($1,40,'mpesa','pending',$2,$3,'stk',$4)`,
    [groupId, checkout, phone, invoiceId],
  );
  const stk = () =>
    handleSTKCallback(
      {
        Body: {
          stkCallback: {
            MerchantRequestID: 'merchant',
            CheckoutRequestID: checkout,
            ResultCode: 0,
            ResultDesc: 'Success',
            CallbackMetadata: {
              Item: [
                { Name: 'Amount', Value: 40 },
                { Name: 'MpesaReceiptNumber', Value: 'STKINV0001' },
                { Name: 'PhoneNumber', Value: phone },
              ],
            },
          },
        },
      },
      '0.0.0.0',
      { skipIpCheck: true },
    );
  await Promise.all([stk(), stk()]);
  expect(await balance()).toEqual([{ paid_amount: '40.00', status: 'pending', documents: 1 }]);
  expect(
    await rawQuery(
      `SELECT count(DISTINCT je.id)::int AS entries, sum(jl.debit)::numeric(15,2) AS debit,
            sum(jl.credit)::numeric(15,2) AS credit
       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id
      WHERE je.group_id=$1 AND je.reference='STKINV0001'`,
      [groupId],
    ),
  ).toEqual([{ entries: 1, debit: '40.00', credit: '40.00' }]);
  const confirm = () => payBill('C2BINV0001', invoiceNumber, phone);
  await Promise.all([confirm(), confirm()]);
  expect(await balance()).toEqual([{ paid_amount: '100.00', status: 'completed', documents: 2 }]);
  expect(
    await rawQuery('SELECT channel,allocation_status FROM payments WHERE invoice_id=$1 ORDER BY channel', [invoiceId]),
  ).toEqual([
    { channel: 'paybill', allocation_status: 'allocated' },
    { channel: 'stk', allocation_status: 'allocated' },
  ]);

  // A reversal has its own receipt. Use the request's original transaction.
  const [{ id: reversalId }] = await rawQuery<{ id: string }>(
    `INSERT INTO mpesa_reversals(group_id,original_receipt_number,originator_conversation_id,amount,requested_by)
     VALUES ($1,'STKINV0001','invoice-reversal',40,$2) RETURNING id`,
    [groupId, officerId],
  );
  await reversal('unknown', 'C2BINV0001');
  expect(await balance()).toEqual([{ paid_amount: '100.00', status: 'completed', documents: 2 }]);
  const reverse = () => reversal('invoice-reversal', 'REVINV0001');
  await Promise.all([reverse(), reverse()]);
  await reversal('invoice-reversal', 'REVINV0001', 1);
  expect((await stk()).success).toBe(false);
  expect(await balance()).toEqual([{ paid_amount: '60.00', status: 'pending', documents: 2 }]);
  expect(
    await rawQuery(`SELECT status,allocation_status FROM payments WHERE invoice_id=$1 AND channel='stk'`, [invoiceId]),
  ).toEqual([{ status: 'reversed', allocation_status: 'reversed' }]);
  expect(await rawQuery(`SELECT status FROM mpesa_reversals WHERE id=$1`, [reversalId])).toEqual([
    { status: 'completed' },
  ]);
  expect(
    await rawQuery(
      `SELECT l.account_id FROM journal_entries j JOIN journal_lines l ON l.journal_entry_id=j.id
    WHERE j.group_id=$1 AND j.reference IN ('STKINV0001',$2)
    GROUP BY l.account_id HAVING sum(l.debit)<>sum(l.credit)`,
      [groupId, 'REV-' + reversalId],
    ),
  ).toEqual([]);
});

it('queues an unknown invoice even when the phone identifies a member', async () => {
  const { officerId, balance } = await fixture();
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [officerId]);
  await payBill('UNKNOWNINV', 'INV-2026-999999', phone);
  expect(await rawQuery('SELECT receipt FROM mpesa_unrouted WHERE receipt=$1', ['UNKNOWNINV'])).toHaveLength(1);
  expect(await balance()).toEqual([{ paid_amount: '0.00', status: 'pending', documents: 0 }]);
});

it('flags partial and cross-group reversals without cancelling a full PayBill payment', async () => {
  const { groupId, officerId, invoiceNumber, balance } = await fixture();
  const other = await createTestGroup();
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [officerId]);
  await payBill('ORIGINAL01', invoiceNumber, phone);
  await rawQuery(
    `INSERT INTO mpesa_reversals(group_id,original_receipt_number,originator_conversation_id,amount,requested_by)
     VALUES ($1,'ORIGINAL01','partial',20,$2), ($3,'ORIGINAL01','wrong-group',60,$4)`,
    [groupId, officerId, other.groupId, other.officerId],
  );
  await reversal('partial', 'PARTIAL001');
  await reversal('wrong-group', 'ORIGINAL01');
  expect(
    await rawQuery(`SELECT id FROM mpesa_reversals WHERE original_receipt_number='ORIGINAL01'
    AND status='completed' AND audit_notes LIKE '%Reconciliation required%'`),
  ).toHaveLength(2);
  expect(await rawQuery(`SELECT status FROM payments WHERE mpesa_receipt_number='ORIGINAL01'`)).toEqual([
    { status: 'completed' },
  ]);
  expect(await balance()).toEqual([{ paid_amount: '60.00', status: 'pending', documents: 1 }]);
});

it('reverses a legacy PayBill receipt with no payment link and preserves the original receipt', async () => {
  const { groupId, officerId, invoiceId, invoiceNumber, balance } = await fixture();
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [officerId]);
  await payBill('LEGACY0001', invoiceNumber, phone);
  await rawQuery(
    `UPDATE payments SET invoice_id=NULL,allocation_status='received' WHERE mpesa_receipt_number='LEGACY0001'`,
  );
  await rawQuery(
    `INSERT INTO mpesa_reversals(group_id,original_receipt_number,originator_conversation_id,amount,requested_by)
    VALUES ($1,'LEGACY0001','legacy',60,$2)`,
    [groupId, officerId],
  );
  await reversal('legacy', 'REVERSED01');
  await payBill('LEGACY0001', invoiceNumber, phone);
  expect(await balance()).toEqual([{ paid_amount: '0.00', status: 'pending', documents: 1 }]);
  expect(await rawQuery(`SELECT status FROM payments WHERE invoice_id=$1`, [invoiceId])).toEqual([
    { status: 'reversed' },
  ]);
});

it('routes the numbers generated for one-off and scheduled invoices', async () => {
  const { groupId, officerId, invoiceId } = await fixture();
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [officerId]);
  await rawQuery('UPDATE invoices SET invoice_number=next_invoice_number() WHERE id=$1', [invoiceId]);
  await rawQuery(
    `INSERT INTO invoice_schedules(group_id,amount,description,frequency_days,next_run_at)
 VALUES ($1,60,'Monthly fee',30,now())`,
    [groupId],
  );
  await processRecurringInvoices();
  const invoices = await rawQuery<{ invoice_number: string }>(
    'SELECT invoice_number FROM invoices WHERE group_id=$1 ORDER BY total_amount DESC',
    [groupId],
  );
  expect(invoices).toHaveLength(2);
  for (const [index, invoice] of invoices.entries()) {
    const reference = invoice.invoice_number.toUpperCase();
    expect(await validateC2BAccount(reference)).toEqual({ accept: true });
    await payBill('BILL00000' + index, reference, phone);
  }
  expect(
    await rawQuery(`SELECT paid_amount,status FROM invoices WHERE group_id=$1 ORDER BY total_amount DESC`, [groupId]),
  ).toEqual([
    { paid_amount: '60.00', status: 'pending' },
    { paid_amount: '60.00', status: 'completed' },
  ]);
});
