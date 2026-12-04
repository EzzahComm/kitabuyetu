import type { PoolClient } from 'pg';
import { insertJob } from '@/lib/jobs/db';

// Called by confirmed STK and PayBill allocations in their existing transaction.
export async function recordInvoiceReceipt(db: PoolClient, invoiceId: string, reference: string, amount: number) {
  const issued = await db.query(
    `INSERT INTO payment_receipts(group_id,invoice_id,receipt_number,amount_paid,payment_method,mpesa_receipt)
     SELECT group_id,id,$2,$3,'mpesa',$2 FROM invoices WHERE id=$1
     ON CONFLICT (receipt_number) DO NOTHING RETURNING id`,
    [invoiceId, reference, amount],
  );
  if (issued.rowCount)
    await insertJob('billing_document', { kind: 'receipt', id: issued.rows[0].id }, { priority: 5 }, db);
}
