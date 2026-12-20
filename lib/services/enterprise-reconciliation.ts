import { withAdminDb } from '@/lib/db';
import { queryStkStatus } from './daraja.service';
import { stkQueryOutcome } from './mpesa-reconciliation.service';
import { lifecycleEnabled } from './enterprise-period';

// A successful status query has no verified receipt or amount. Only the
// authenticated callback may settle an invoice, including after a late result.
export async function checkEnterprisePrompt() {
  if (!lifecycleEnabled()) return { message: 'Enterprise reconciliation disabled' };
  const {
    rows: [attempt],
  } = await withAdminDb((db) =>
    db.query(`WITH candidate AS (
 SELECT id FROM enterprise_stk_attempts WHERE outcome='pending' AND initiated_at<now()-interval '5 minutes'
 AND (checked_at IS NULL OR checked_at<now()-interval '10 minutes')
 ORDER BY checked_at NULLS FIRST, initiated_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE enterprise_stk_attempts a SET checked_at=now() FROM candidate c WHERE a.id=c.id
 RETURNING a.id,a.checkout_id,a.merchant_id`),
  );
  if (!attempt) return { message: 'No stale Enterprise prompts' };
  let outcome = 'review';
  if (attempt.checkout_id && attempt.merchant_id) {
    const r = await queryStkStatus(attempt.checkout_id);
    if (
      String(r.responseCode) === '0' &&
      r.checkoutRequestId === attempt.checkout_id &&
      r.merchantRequestId === attempt.merchant_id
    ) {
      const status = stkQueryOutcome(r.resultCode);
      outcome = status === 'failed' ? 'failed' : status === null ? 'pending' : 'review';
    }
  }
  await withAdminDb((db) =>
    db.query("UPDATE enterprise_stk_attempts SET outcome=$2 WHERE id=$1 AND outcome='pending'", [attempt.id, outcome]),
  );
  return { message: 'Checked Enterprise prompt', outcome };
}

const exceptionSql = ` SELECT i.reference,CASE
 WHEN i.received<>coalesce((SELECT sum(r.amount) FROM enterprise_mpesa_receipts r WHERE r.reference=i.reference),0)
 OR (i.settled_at IS NOT NULL)<>(i.received>=i.amount) THEN 'Receipt totals differ'
 WHEN i.received>i.amount THEN 'Overpayment'
 WHEN i.review_required OR (i.settled_at IS NULL AND i.subscription_id IS NOT NULL AND NOT EXISTS
 (SELECT FROM organization_subscriptions s WHERE s.id=i.subscription_id AND s.organization_id=i.organization_id AND s.status='active')) THEN 'Plan or billing period changed'
 WHEN i.settled_at IS NOT NULL AND NOT EXISTS(SELECT FROM enterprise_coverage c WHERE c.organization_id=i.organization_id AND c.paid_until>i.due_at) THEN 'Paid coverage missing'
 WHEN EXISTS(SELECT FROM enterprise_stk_attempts a WHERE a.reference=i.reference AND (a.outcome='review' OR (a.outcome='pending' AND a.initiated_at<now()-interval '30 minutes'))) THEN 'Check M-Pesa prompt'
 END AS issue FROM enterprise_invoices i`;

export async function enterpriseExceptions(id: string) {
  const { rows } = await withAdminDb((db) =>
    db.query(
      `SELECT * FROM (${exceptionSql} WHERE i.organization_id=$1 ORDER BY i.due_at DESC) checks WHERE issue IS NOT NULL`,
      [id],
    ),
  );
  return rows;
}

export async function auditEnterpriseInvoices() {
  if (!lifecycleEnabled()) return { message: 'Enterprise reconciliation disabled' };
  const { rows } = await withAdminDb((db) =>
    db.query(
      `SELECT issue,count(*)::int AS total FROM (${exceptionSql}) checks WHERE issue IS NOT NULL GROUP BY issue`,
    ),
  );
  const exceptions = rows.reduce((sum, row) => sum + row.total, 0);
  return { message: `Enterprise invoice exceptions: ${exceptions}`, exceptions, counts: rows };
}
