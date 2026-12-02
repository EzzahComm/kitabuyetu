import { withAdminDb } from '@/lib/db';
import { insertJob } from '@/lib/jobs/db';
import { NotFoundError } from '@/lib/utils/errors';
import type { DocumentKind, DocumentPage, DocumentRow, QuoteAccount } from '@/lib/billing/document-history';

export type BillingScope = { kind: 'admin' } | { kind: 'group' | 'enterprise'; id: string };
const documents = `(
  SELECT 'quotation' AS kind, q.id::text, q.quotation_number AS number, q.details->>'client' AS client,
    q.issued_at AS date, (SELECT sum((l->>'quantity')::numeric*(l->>'unitPrice')::numeric)
      FROM jsonb_array_elements(q.details->'items') l) AS amount, NULL::numeric AS balance, NULL::text AS related_invoice,
    q.group_id, q.organization_id FROM billing_quotations q
  UNION ALL SELECT 'invoice',i.id::text,i.invoice_number,g.name,i.invoice_date,i.total_amount,i.total_amount-i.paid_amount,NULL,
    i.group_id,NULL FROM invoices i JOIN groups g ON g.id=i.group_id
  UNION ALL SELECT 'receipt',r.id::text,r.receipt_number,g.name,r.payment_date,r.amount_paid,NULL,i.invoice_number,
    r.group_id,NULL FROM payment_receipts r JOIN invoices i ON i.id=r.invoice_id AND i.group_id=r.group_id JOIN groups g ON g.id=r.group_id
  UNION ALL SELECT 'enterprise_invoice',i.reference,i.reference,o.name,i.due_at,i.amount,greatest(0,i.amount-i.received),NULL,
    NULL,i.organization_id FROM enterprise_invoices i JOIN organizations o ON o.id=i.organization_id
  UNION ALL SELECT 'enterprise_receipt',r.receipt,r.receipt,o.name,r.received_at,r.amount,NULL,r.reference,
    NULL,i.organization_id FROM enterprise_mpesa_receipts r JOIN enterprise_invoices i ON i.reference=r.reference JOIN organizations o ON o.id=i.organization_id
) d`;
function owner(scope: BillingScope) {
  if (scope.kind === 'admin') return { sql: 'TRUE', params: [] as string[] };
  return { sql: scope.kind === 'group' ? 'd.group_id=$1' : 'd.organization_id=$1', params: [scope.id] };
}
export async function listDocuments(scope: BillingScope, search: string, page: number): Promise<DocumentPage> {
  const { sql, params } = owner(scope);
  const term = params.length + 1;
  const { rows } = await withAdminDb((db) =>
    db.query<DocumentRow>(
      `SELECT d.kind,d.id,d.number,d.client,d.date,d.amount,d.balance,d.related_invoice,
       (SELECT j.status FROM job_queue j WHERE j.type='billing_document'
           AND j.dedup_key='pdf-copy:'||d.kind||':'||d.id ORDER BY j.created_at DESC LIMIT 1) AS copy_status
     FROM ${documents} WHERE ${sql}
       AND ($${term}='' OR strpos(lower(concat_ws(' ', d.number,d.client,d.related_invoice,replace(d.kind,'_',' '))),lower($${term}))>0)
     ORDER BY (lower(d.number)=lower($${term})) DESC,d.date DESC,d.kind,d.id LIMIT 21 OFFSET $${term + 1}`,
      [...params, search, page * 20],
    ),
  );
  return { documents: rows.slice(0, 20), hasMore: rows.length > 20 };
}

// Resolve ownership again at the action boundary. Copy jobs only contain record identifiers.
export async function queueDocumentCopy(scope: BillingScope, kind: DocumentKind, id: string) {
  const { sql, params } = owner(scope);
  return withAdminDb(async (db) => {
    const visible = await db.query(
      `SELECT 1 FROM ${documents} WHERE ${sql} AND kind=$${params.length + 1} AND id=$${params.length + 2}`,
      [...params, kind, id],
    );
    if (!visible.rowCount) throw new NotFoundError('Billing document');
    const key = 'pdf-copy:' + kind + ':' + id;
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
    const recent = await db.query(
      `SELECT status FROM job_queue WHERE type='billing_document' AND dedup_key=$1
      AND (status IN ('pending','processing') OR (status='completed' AND created_at>now()-interval '1 minute'))
      ORDER BY created_at DESC LIMIT 1`,
      [key],
    );
    if (recent.rowCount) return { status: recent.rows[0].status as string };
    await insertJob('billing_document', { kind, id, copy: true }, { priority: 5, dedup_key: key }, db);
    return { status: 'pending' };
  });
}
export async function searchQuoteAccounts(query: string) {
  const { rows } = await withAdminDb((db) =>
    db.query<QuoteAccount>(
      `SELECT * FROM (SELECT 'group' AS kind,id,name,email FROM groups WHERE is_active
     UNION ALL SELECT 'organization',id,name,email FROM organizations WHERE is_active) a
     WHERE strpos(lower(name),lower($1))>0 ORDER BY name,kind,id LIMIT 30`,
      [query],
    ),
  );
  return rows;
}
