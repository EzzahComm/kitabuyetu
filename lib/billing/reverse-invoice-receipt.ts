import type { PoolClient } from 'pg';
import { postSystemJournal } from '@/lib/services/accounting.service';

// The caller owns the completed -> reversed payment transition. Preserve the
// original receipt and its unique key so a replay cannot credit it again.
export async function reverseInvoiceReceipt(
  db: PoolClient,
  groupId: string,
  invoiceId: string,
  original: string,
  amount: string,
  reversalId: string,
) {
  const updated = await db.query(
    `UPDATE invoices i
        SET paid_amount=i.paid_amount-r.amount_paid,
            status=CASE WHEN i.paid_amount-r.amount_paid < i.total_amount
                        THEN 'pending'::payment_status ELSE i.status END
       FROM payment_receipts r
      WHERE i.group_id=$1 AND i.id=$2 AND r.invoice_id=i.id AND r.group_id=i.group_id
        AND r.mpesa_receipt=$3 AND r.receipt_number=$3 AND r.amount_paid=$4
        AND i.paid_amount>=r.amount_paid AND i.status IN ('pending','completed')`,
    [groupId, invoiceId, original, amount],
  );
  if (updated.rowCount !== 1) throw new Error('Invoice reversal needs receipt reconciliation');

  // Reverse the original lines. Account templates can change after payment.
  const { rows } = await db.query<{
    id: string;
    is_test: boolean;
    account_code: string;
    debit: string;
    credit: string;
  }>(
    `SELECT j.id,j.is_test,a.account_code,l.debit,l.credit
       FROM journal_entries j JOIN journal_lines l ON l.journal_entry_id=j.id AND l.group_id=j.group_id
       JOIN accounts a ON a.id=l.account_id AND a.group_id=j.group_id
      WHERE j.group_id=$1 AND j.reference=$2 AND j.status='posted' AND j.posted_via='system'`,
    [groupId, original],
  );
  if (!rows.length) return;
  const cents = rows.reduce((sum, line) => sum + Math.round(Number(line.debit) * 100), 0);
  if (rows.some((line) => line.id !== rows[0].id) || cents !== Math.round(Number(amount) * 100))
    throw new Error('Ambiguous invoice journal for reversal');
  const entry = await postSystemJournal(
    db,
    groupId,
    null,
    `Reversal of invoice payment ${original}`,
    rows.map((line) => ({ accountCode: line.account_code, debit: Number(line.credit), credit: Number(line.debit) })),
    { reference: `REV-${reversalId}`, isTest: rows[0].is_test },
  );
  if (!entry) throw new Error('Failed to post invoice reversal');
}
