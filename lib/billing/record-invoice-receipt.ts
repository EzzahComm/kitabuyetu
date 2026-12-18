import type { PoolClient } from 'pg';
import { insertJob } from '@/lib/jobs/db';

type InvoiceTarget = { groupId: string } & ({ invoiceId: string } | { invoiceNumber: string });

// The callback handles ordinary retries upstream. A receipt collision here must
// roll back the caller's transaction, including payment and journal changes.
export async function recordInvoiceReceipt(db: PoolClient, target: InvoiceTarget, reference: string, amount: number) {
  const byId = 'invoiceId' in target;
  const { rows } = await db.query<{ id: string; invoice_id: string }>(
    `WITH issued AS (
       INSERT INTO payment_receipts(group_id,invoice_id,receipt_number,amount_paid,payment_method,mpesa_receipt)
       SELECT group_id,id,$3,$4,'mpesa',$3 FROM invoices
       WHERE group_id=$1 AND ${byId ? 'id' : 'invoice_number'}=$2
       RETURNING id, invoice_id, amount_paid
     )
     UPDATE invoices i
     SET paid_amount=i.paid_amount+r.amount_paid,
         status=CASE WHEN i.paid_amount+r.amount_paid >= i.total_amount
                     THEN 'completed'::payment_status ELSE i.status END
     FROM issued r WHERE i.id=r.invoice_id
     RETURNING r.id, r.invoice_id`,
    [target.groupId, byId ? target.invoiceId : target.invoiceNumber, reference, amount.toFixed(2)],
  );
  if (!rows[0]) throw new Error('Invoice not found in payment group');
  await insertJob('billing_document', { kind: 'receipt', id: rows[0].id }, { priority: 5 }, db);
  return rows[0].invoice_id;
}
