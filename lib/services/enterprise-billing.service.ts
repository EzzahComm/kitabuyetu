import { graceEndSql, lifecycleEnabled } from './enterprise-period';
import { billingAttachment, dateLabel, invoiceInstructions, money } from '@/components/pdf/billing-document';
import { enqueuePlatformEvent } from './platform-delivery';
import { insertJob } from '@/lib/jobs/db';
import { sendTemplatedEmail } from './email.service';
import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { AppError, ValidationError } from '@/lib/utils/errors';
import { sendEmailWithFallback } from '@/lib/email/provider';
import { wrapWithBranding } from '@/lib/email/templates/engine';
import { initiateStkPush } from './daraja.service';

const enterpriseEmail = `coalesce(nullif(trim(o.email),''),(
        SELECT m.email FROM organization_members om JOIN members m ON m.id=om.member_id
        WHERE om.organization_id=o.id AND om.status='active' AND om.org_role='lead' AND m.email IS NOT NULL
        ORDER BY om.member_id LIMIT 1))`;

const coverageQuery = () => `
  SELECT c.organization_id, c.trial_ends_at, c.paid_until, s.monthly_fee, s.plan_type, s.id AS subscription_id,
    ${lifecycleEnabled() ? 'c.trial_policy IS NOT NULL' : 'false'} AS enrolled,
    ${lifecycleEnabled() ? 'coalesce(c.invoice_lead_days,0)' : '0'} AS lead_days,
    ${graceEndSql()} AS grace_ends_at,
    greatest(c.trial_ends_at, c.paid_until) AS due_at,
    CASE WHEN c.paid_until > now() THEN 'paid'
         WHEN c.trial_ends_at > now() THEN 'trial'
         WHEN s.plan_type IS NULL THEN 'unassigned'
         WHEN s.monthly_fee = 0 THEN 'complimentary'
         WHEN ${graceEndSql()}>now() THEN 'grace_period'
         WHEN ${lifecycleEnabled() ? 'c.trial_policy IS NOT NULL' : 'false'} THEN 'read_only'
         ELSE 'awaiting_payment' END AS state
  FROM enterprise_coverage c LEFT JOIN organization_subscriptions s
    ON s.organization_id=c.organization_id AND s.status='active'`;

export async function assertEnterpriseCoverage(id: string, read = false) {
  const allowed = await withAdminDb((db) =>
    db.query(
      `SELECT state FROM (${coverageQuery()}) p WHERE organization_id=$1 AND (state IN ('trial','complimentary','paid','grace_period') OR ($2 AND state='read_only'))`,
      [id, read],
    ),
  );
  if (!allowed.rowCount)
    throw new AppError('Open Enterprise Billing to restore access.', 'ENTERPRISE_PAYMENT_REQUIRED', 402);
  return read ? String(allowed.rows[0].state) : undefined;
}

async function issueDueInvoices(db: PoolClient, id: string | null) {
  await db.query(
    `INSERT INTO enterprise_invoices(organization_id,due_at,plan_type,amount,subscription_id)
    SELECT organization_id,due_at,plan_type,monthly_fee,CASE WHEN enrolled THEN subscription_id END FROM (${coverageQuery()}) p
    WHERE monthly_fee>0 AND due_at<=now()+lead_days*interval '24 hours'
    AND EXISTS(SELECT FROM organizations o WHERE o.id=p.organization_id AND o.is_active)
    AND ($1::uuid IS NULL OR organization_id=$1)
    ON CONFLICT (organization_id,due_at) DO NOTHING`,
    [id],
  );
}

export async function getEnterpriseBilling(id: string, actor?: string) {
  return withAdminDb(async (db) => {
    await issueDueInvoices(db, id);
    const { rows } = await db.query(
      `SELECT p.state,p.trial_ends_at,p.paid_until,p.due_at,p.grace_ends_at,
      coalesce(i.review_required OR (i.subscription_id IS NOT NULL AND i.subscription_id IS DISTINCT FROM p.subscription_id),false) AS needs_review,
      CASE WHEN NOT i.review_required AND (i.subscription_id IS NULL OR i.subscription_id=p.subscription_id) THEN i.reference END AS reference,
      EXISTS(SELECT FROM organization_members om WHERE om.organization_id=p.organization_id AND om.member_id=$2 AND om.status='active' AND om.org_role='lead') AS can_prompt,
      EXISTS(SELECT FROM enterprise_stk_attempts a WHERE a.reference=i.reference AND (a.outcome='review' OR (a.outcome='pending' AND (${lifecycleEnabled()} OR a.initiated_at>now()-interval '90 seconds')))) AS prompt_pending,
      i.amount-i.received AS balance
      FROM (${coverageQuery()}) p LEFT JOIN enterprise_invoices i ON i.organization_id=p.organization_id
        AND i.due_at=p.due_at AND (i.settled_at IS NULL OR i.review_required)
      WHERE p.organization_id=$1`,
      [id, actor ?? null],
    );
    return { ...(rows[0] ?? { state: 'unassigned' }), paybill: process.env.MPESA_SHORTCODE };
  });
}

export async function sendEnterpriseInvoice() {
  const invoice = await withAdminDb(async (db) => {
    await issueDueInvoices(db, null);
    const { rows } = await db.query(`WITH candidate AS (
      SELECT i.reference,o.name AS client,${enterpriseEmail} AS email
      FROM enterprise_invoices i JOIN organizations o ON o.id=i.organization_id
      JOIN (${coverageQuery()}) p ON p.organization_id=i.organization_id AND p.due_at=i.due_at
      WHERE o.is_active AND p.monthly_fee>0 AND NOT i.review_required
      AND (i.subscription_id IS NULL OR i.subscription_id=p.subscription_id)
      AND settled_at IS NULL AND email_sent_at IS NULL
        AND (last_email_attempt IS NULL OR last_email_attempt < now()-interval '15 minutes')
      ORDER BY last_email_attempt NULLS FIRST,i.due_at LIMIT 1 FOR UPDATE OF i SKIP LOCKED)
      UPDATE enterprise_invoices i SET last_email_attempt=now() FROM candidate c WHERE c.reference=i.reference
      RETURNING c.email,c.client,i.reference,i.plan_type,i.due_at,i.amount,i.received,i.amount-i.received AS balance`);
    return rows[0];
  });
  if (!invoice) return { message: 'No enterprise invoice due' };
  const delivered = await deliverEnterpriseInvoice(invoice);
  if (!delivered.success || delivered.dryRun) throw new Error('Enterprise invoice email was not accepted.');
  await withAdminDb((db) =>
    db.query('UPDATE enterprise_invoices SET email_sent_at=now() WHERE reference=$1', [invoice.reference]),
  );
  return { message: 'Enterprise invoice sent' };
}

interface EnterpriseInvoiceMail {
  client: string;
  email: string | null;
  reference: string;
  plan_type: string;
  due_at: string;
  amount: string;
  received: string;
  balance: string;
}
export async function sendEnterpriseInvoiceCopy(reference: string, copyId: string) {
  const {
    rows: [invoice],
  } = await withAdminDb((db) =>
    db.query<EnterpriseInvoiceMail>(
      `SELECT i.*,o.name AS client,${enterpriseEmail} AS email,greatest(0,i.amount-i.received) AS balance
      FROM enterprise_invoices i JOIN organizations o ON o.id=i.organization_id WHERE i.reference=$1`,
      [reference],
    ),
  );
  if (!invoice) throw new Error('Enterprise invoice not found.');
  return deliverEnterpriseInvoice(invoice, copyId);
}

async function deliverEnterpriseInvoice(invoice: EnterpriseInvoiceMail, copyId?: string) {
  if (!invoice.email || (Number(invoice.balance) > 0 && !process.env.MPESA_SHORTCODE))
    throw new Error('Enterprise invoice needs a recipient and PayBill.');
  const text =
    Number(invoice.balance) <= 0
      ? `Your Kitabu Yetu Enterprise invoice ${invoice.reference} is paid in full. The invoice PDF is attached.`
      : `Your Kitabu Yetu Enterprise ${invoice.plan_type} invoice ${invoice.reference} has a balance of KES ${invoice.balance}. Pay by M-Pesa to PayBill ${process.env.MPESA_SHORTCODE}, account ${invoice.reference}, or request an STK push from Enterprise Billing. Due on ${dateLabel(invoice.due_at)}. Full payment adds one month and preserves any remaining coverage.`;
  return sendEmailWithFallback({
    referenceId: copyId,
    referenceType: copyId ? 'enterprise_invoice_copy' : undefined,
    attachments: [
      await billingAttachment({
        kind: 'Invoice',
        number: invoice.reference,
        client: invoice.client,
        metadata: [['Due date', dateLabel(invoice.due_at)]],
        items: [
          {
            description: 'Kitabu Yetu Enterprise subscription',
            plan: invoice.plan_type,
            quantity: '1',
            rate: Number(invoice.amount),
            amount: Number(invoice.amount),
          },
        ],
        totals: [
          ['Invoice total', Number(invoice.amount)],
          ['Paid to date', Number(invoice.received)],
          ['Balance due', Number(invoice.balance)],
        ],
        instructions: Number(invoice.balance) > 0 ? invoiceInstructions(invoice.reference) : undefined,
      }),
    ],
    to: invoice.email,
    subject: `Kitabu Yetu invoice ${invoice.reference}`,
    text,
    html: wrapWithBranding(
      `<p>${text}</p><p><a href="https://kitabuyetu.co.ke/enterprise/billing">Open Enterprise Billing</a></p>`,
      {},
    ),
    category: 'billing',
    templateKey: 'enterprise_subscription_invoice',
  });
}

export async function promptEnterprisePayment(id: string, phone: string, actor: string) {
  const lead = await withAdminDb((db) =>
    db.query(
      "SELECT 1 FROM organization_members WHERE organization_id=$1 AND member_id=$2 AND status='active' AND org_role='lead'",
      [id, actor],
    ),
  );
  if (!lead.rowCount) throw new AppError('An active organisation lead must request payment.', 'FORBIDDEN', 403);
  const billing = await getEnterpriseBilling(id);
  if (!billing.reference) throw new ValidationError('There is no outstanding invoice.');
  const { attemptId, amount } = await withAdminDb(async (db) => {
    const claim = await db.query(
      `UPDATE enterprise_invoices i SET last_prompt_at=now()
    FROM (${coverageQuery()}) p
    WHERE i.reference=$1 AND p.organization_id=$2 AND i.organization_id=p.organization_id AND i.due_at=p.due_at
    AND (i.subscription_id IS NULL OR i.subscription_id=p.subscription_id)
    AND EXISTS (SELECT FROM organization_members om WHERE om.organization_id=i.organization_id AND om.member_id=$3 AND om.status='active' AND om.org_role='lead')
    AND NOT EXISTS(SELECT FROM enterprise_stk_attempts a WHERE a.reference=i.reference AND (a.outcome='review' OR (${lifecycleEnabled()} AND a.outcome='pending')))
    AND NOT i.review_required AND i.settled_at IS NULL AND (i.last_prompt_at IS NULL OR i.last_prompt_at<now()-interval '90 seconds')
    RETURNING i.amount-i.received AS balance`,
      [billing.reference, id, actor],
    );
    if (!claim.rowCount) throw new ValidationError('Refresh billing before requesting another prompt.');
    const amount = Number(claim.rows[0].balance);
    if (!Number.isSafeInteger(amount) || amount <= 0)
      throw new ValidationError('Use PayBill for a balance containing cents.');
    const attempt = await db.query(
      "INSERT INTO enterprise_stk_attempts(reference,amount,initiated_at,outcome) VALUES ($1,$2,now(),'pending') RETURNING id",
      [billing.reference, amount],
    );
    return { attemptId: attempt.rows[0].id, amount };
  });
  const response = await initiateStkPush({
    enterpriseAttempt: attemptId,
    phone,
    amount,
    accountReference: billing.reference,
    description: 'Enterprise invoice',
  });
  if (response.responseCode !== '0' || !response.checkoutRequestId || !response.merchantRequestId) {
    await withAdminDb((db) =>
      db.query("UPDATE enterprise_stk_attempts SET outcome=$2 WHERE id=$1 AND outcome='pending'", [
        attemptId,
        response.responseCode === '0' ? 'review' : 'failed',
      ]),
    );
    throw new ValidationError('M-Pesa did not accept the prompt.');
  }
  await withAdminDb((db) =>
    db.query(
      'UPDATE enterprise_stk_attempts SET checkout_id=$1,merchant_id=$2 WHERE id=$3 AND (checkout_id IS NULL OR checkout_id=$1)',
      [response.checkoutRequestId, response.merchantRequestId, attemptId],
    ),
  );
}

export async function recordEnterpriseReceipt(
  db: PoolClient,
  reference: string,
  receipt: string,
  amount: number,
  channel: 'paybill' | 'stk',
) {
  if (!receipt.trim() || !/^\d+(\.\d{1,2})?$/.test(String(amount)) || amount <= 0)
    throw new Error('Invalid enterprise payment details.');
  const { rows } = await db.query('SELECT * FROM enterprise_invoices WHERE reference=$1 FOR UPDATE', [reference]);
  if (!rows.length) throw new Error('Enterprise invoice reference needs reconciliation.');
  const payment = await db.query(
    `INSERT INTO enterprise_mpesa_receipts(receipt,reference,amount,channel)
    VALUES ($1,$2,$3,$4) ON CONFLICT (receipt) DO NOTHING`,
    [receipt, reference, amount, channel],
  );
  if (!payment.rowCount) {
    const same = await db.query(
      'SELECT 1 FROM enterprise_mpesa_receipts WHERE receipt=$1 AND reference=$2 AND amount=$3',
      [receipt, reference, amount],
    );
    if (!same.rowCount) throw new Error('Conflicting Enterprise receipt requires reconciliation.');
    return;
  }
  await insertJob('billing_document', { kind: 'enterprise_receipt', id: receipt }, { priority: 5 }, db);
  const updated = await db.query(
    `UPDATE enterprise_invoices SET received=received+$2::numeric,
    settled_at=CASE WHEN received+$2::numeric>=amount THEN coalesce(settled_at,now()) END
    WHERE reference=$1 RETURNING settled_at`,
    [reference, amount],
  );
  if (!rows[0].settled_at && updated.rows[0].settled_at) {
    const applied = await db.query(
      `UPDATE enterprise_coverage SET paid_until=greatest(now(),paid_until,trial_ends_at)+interval '1 month'
      WHERE organization_id=$1 AND NOT $4::boolean
      AND ($2::uuid IS NULL OR (greatest(trial_ends_at,paid_until)=(SELECT due_at FROM enterprise_invoices WHERE reference=$3)
      AND EXISTS(SELECT FROM organization_subscriptions WHERE organization_id=$1 AND id=$2 AND status='active')))`,
      [rows[0].organization_id, rows[0].subscription_id, reference, rows[0].review_required],
    );
    if (!applied.rowCount) {
      await db.query('UPDATE enterprise_invoices SET review_required=true WHERE reference=$1', [reference]);
      return;
    }
    await enqueuePlatformEvent(db, rows[0].organization_id, 'invoice.settled', reference);
  }
}

export async function sendEnterpriseReceipt(receipt: string, copyId?: string) {
  const {
    rows: [r],
  } = await withAdminDb((db) =>
    db.query(
      `SELECT r.*,o.name AS client,${enterpriseEmail} AS email
     FROM enterprise_mpesa_receipts r JOIN enterprise_invoices i ON i.reference=r.reference
     JOIN organizations o ON o.id=i.organization_id WHERE r.receipt=$1`,
      [receipt],
    ),
  );
  if (!r?.email) throw new Error('Enterprise receipt requires a billing contact.');
  const attachment = await billingAttachment({
    kind: 'Receipt',
    number: r.receipt,
    client: r.client,
    metadata: [
      ['Payment date', dateLabel(r.received_at)],
      ['Invoice no.', r.reference],
    ],
    items: [
      { description: 'M-Pesa ' + (r.channel === 'stk' ? 'STK payment' : 'PayBill payment'), amount: Number(r.amount) },
    ],
    totals: [['Amount received', Number(r.amount)]],
  });
  return sendTemplatedEmail({
    templateKey: 'payment_receipt',
    referenceId: copyId,
    referenceType: copyId ? 'enterprise_receipt_copy' : undefined,
    to: r.email,
    attachments: [attachment],
    vars: {
      receiptNumber: r.receipt,
      recipientName: r.client,
      invoiceNumber: r.reference,
      amountPaid: money(Number(r.amount)),
      paymentDate: dateLabel(r.received_at),
      paymentMethod: 'M-Pesa',
    },
  });
}
