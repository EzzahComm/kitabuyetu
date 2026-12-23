import { billingToday } from '@/lib/billing/subscription-window';
import { billingAttachment, invoiceInstructions } from '@/components/pdf/billing-document';
import { insertJob } from '@/lib/jobs/db';
import { departmentEmail } from '@/lib/departments';
import { sendTemplatedEmail } from './email.service';
import { withAdminDb } from '@/lib/db';
import { logger } from '@/lib/logger';
import type { EmailResult } from '@/lib/email/provider';

const SHORTCODE = process.env.MPESA_SHORTCODE ?? '';
/**
 * The staff address, when one is configured.
 *
 * The hardcoded `?? 'admin@kitabuyetu.com'` fallback this replaces pointed at
 * a domain this platform does not own — the site is kitabuyetu.co.ke and mail
 * comes from ezzahcomm.co.ke — so in the one situation it existed for (no
 * EMAIL_ADMIN configured) it mailed nowhere, silently, forever. A fallback to
 * an address nobody owns is worse than no fallback: it hides the
 * misconfiguration it was meant to survive.
 *
 * Deliberately NOT made required in lib/env.ts. Failing app boot because an
 * ops alert address is missing would take the whole product down over a
 * notification concern; the two consumers below degrade instead.
 */
const ADMIN_EMAIL: string | undefined = process.env.EMAIL_ADMIN;

// ---------------------------------------------------------------------------
// Internal row shapes returned by the queries below
// ---------------------------------------------------------------------------

interface InvoiceRow {
  id: string;
  group_id: string;
  billing_account_id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  status: string;
  subtotal: string;
  tax_amount: string;
  total_amount: string;
  paid_amount: string;
  notes: string | null;
  // computed / joined columns
  recipient_email: string | null;
  recipient_name: string;
  group_name: string;
}

interface ReceiptRow {
  id: string;
  receipt_number: string;
  group_name: string;
  group_id: string;
  invoice_id: string;
  amount_paid: string;
  payment_date: string;
  payment_method: string;
  // joined
  invoice_number: string;
  invoice_amount_due: string;
  invoice_amount_paid_total: string;
  recipient_email: string | null;
  recipient_name: string;
}

// ---------------------------------------------------------------------------
// Re-usable CTE: resolves recipient email+name for an invoice.
//
// Priority: chairperson member with email → treasurer with email → group.email
// ---------------------------------------------------------------------------
const INVOICE_RECIPIENT_CTE = `
  WITH admin_contact AS (
    SELECT gm.group_id,
           m.first_name || ' ' || m.last_name AS full_name,
           m.email
    FROM group_members gm
    JOIN members m ON m.id = gm.member_id
    WHERE gm.is_active = true AND gm.status='active' AND m.is_active
      AND gm.role IN ('chairperson','treasurer')
      AND m.email IS NOT NULL
    ORDER BY
      CASE gm.role WHEN 'chairperson' THEN 0 ELSE 1 END,
      gm.joined_at ASC
  )
`;

// ─── Invoice Dispatch ─────────────────────────────────────────────────────────

export async function sendInvoiceEmail(
  invoiceId: string,
  scheduledRecipient?: { email: string; name: string },
  copyId?: string,
): Promise<EmailResult> {
  const { rows } = await withAdminDb((db) =>
    db.query(
      `${INVOICE_RECIPIENT_CTE}
       SELECT i.*,
              g.name AS group_name,
              COALESCE(ac.full_name, g.name)  AS recipient_name,
              COALESCE(ac.email,    g.email)  AS recipient_email
       FROM invoices i
       JOIN groups g ON g.id = i.group_id
       LEFT JOIN LATERAL (
         SELECT full_name, email FROM admin_contact
         WHERE group_id = i.group_id LIMIT 1
       ) ac ON true
       WHERE i.id = $1`,
      [invoiceId],
    ),
  );
  if (!rows.length) return { success: false, provider: 'none', error: 'Invoice not found' };

  const inv = rows[0] as InvoiceRow;
  if (scheduledRecipient) {
    inv.recipient_email = scheduledRecipient.email;
    inv.recipient_name = scheduledRecipient.name;
  }
  if (!inv.recipient_email) {
    return { success: false, provider: 'none', error: 'No recipient email found for this group' };
  }

  const amountDue = parseFloat(inv.total_amount) - parseFloat(inv.paid_amount);

  const { rows: lines } = await withAdminDb((db) =>
    db.query(
      'SELECT description, quantity, unit_price, total FROM invoice_items WHERE invoice_id=$1 AND group_id=$2 ORDER BY created_at, id',
      [invoiceId, inv.group_id],
    ),
  );
  const attachment = await billingAttachment({
    kind: 'Invoice',
    number: inv.invoice_number,
    client: inv.group_name,
    metadata: [
      ['Issue date', formatDate(inv.invoice_date)],
      ['Due date', formatDate(inv.due_date)],
    ],
    items: lines.length
      ? lines.map((line) => ({
          description: line.description,
          quantity: String(Number(line.quantity)),
          rate: Number(line.unit_price),
          amount: Number(line.total),
        }))
      : [{ description: inv.notes || 'Billed services', amount: Number(inv.subtotal) }],
    totals: [
      ['Subtotal', Number(inv.subtotal)],
      ['Tax', Number(inv.tax_amount)],
      ['Invoice total', Number(inv.total_amount)],
      ['Paid to date', Number(inv.paid_amount)],
      ['Balance due', amountDue],
    ],
    notes: lines.length ? (inv.notes ?? undefined) : undefined,
    instructions: invoiceInstructions(inv.invoice_number),
  });

  const result = await sendTemplatedEmail({
    templateKey: 'invoice',
    to: inv.recipient_email,
    vars: {
      invoiceNumber: inv.invoice_number,
      recipientName: inv.recipient_name,
      groupName: inv.group_name,
      invoiceDate: formatDate(inv.invoice_date),
      dueDate: formatDate(inv.due_date),
      amountDue: formatMoney(amountDue),
      shortcode: SHORTCODE,
      notes: inv.notes ?? '',
    },
    groupId: inv.group_id,
    attachments: [attachment],
    referenceId: copyId ?? invoiceId,
    referenceType: copyId ? 'invoice_copy' : 'invoice',
  });

  if (result.success && !result.dryRun) {
    await withAdminDb(async (db) => {
      await db.query(`UPDATE invoices SET emailed_at = NOW() WHERE id = $1`, [invoiceId]);

      // Record audit log for invoice email sent (system-triggered)
      await db.query(
        `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          null, // system-triggered email
          'invoice.email_sent',
          'invoice',
          invoiceId,
          JSON.stringify({ emailed_at: null }),
          JSON.stringify({ emailed_at: new Date().toISOString() }),
        ],
      );
    }).catch(() => {});
  }

  return result;
}

// ─── Overdue Reminders (3 escalation levels + admin CC at level 2+) ──────────

export async function sendOverdueInvoiceReminders(): Promise<void> {
  const { rows } = await withAdminDb((db) =>
    db.query(
      `${INVOICE_RECIPIENT_CTE}
       SELECT i.*,
              g.name AS group_name,
              COALESCE(ac.full_name, g.name)  AS recipient_name,
              COALESCE(ac.email,    g.email)  AS recipient_email,
              ${billingToday} - i.due_date AS days_overdue
       FROM invoices i
       JOIN groups g ON g.id = i.group_id
       LEFT JOIN LATERAL (
         SELECT full_name, email FROM admin_contact
         WHERE group_id = i.group_id LIMIT 1
       ) ac ON true
       WHERE i.status = 'pending'
         AND i.paid_amount < i.total_amount
         AND i.due_date < ${billingToday}
         AND (i.overdue_notice_level < 3 OR i.overdue_notice_level IS NULL)
       ORDER BY i.due_date ASC`,
      [],
    ),
  );

  for (const inv of rows) {
    const days: number = inv.days_overdue ?? 0;
    const level: number = inv.overdue_notice_level ?? 0;

    // Level 1: 3–7 days overdue | Level 2: 8–14 days | Level 3: 15+ days
    const targetLevel = days >= 15 ? 3 : days >= 8 ? 2 : days >= 3 ? 1 : 0;
    if (targetLevel === 0 || targetLevel <= level) continue;
    if (!inv.recipient_email) continue;

    const amountDue = parseFloat(inv.total_amount) - parseFloat(inv.paid_amount);
    const templateKey = `invoice_overdue_${targetLevel}` as
      'invoice_overdue_1' | 'invoice_overdue_2' | 'invoice_overdue_3';

    const vars = {
      invoiceNumber: inv.invoice_number,
      recipientName: inv.recipient_name,
      groupName: inv.group_name,
      dueDate: formatDate(inv.due_date),
      amountDue: formatMoney(amountDue),
      daysOverdue: String(days),
      shortcode: SHORTCODE,
      // Never blank: this renders inside "Contact <strong>{{adminEmail}}</strong>"
      // in a customer-facing overdue notice. EMAIL_FROM is required and real,
      // so an unconfigured EMAIL_ADMIN degrades to an address we own instead
      // of to an empty sentence.
      adminEmail: departmentEmail('billing'),
    };

    const delivery = await sendTemplatedEmail({
      templateKey,
      to: inv.recipient_email,
      vars,
      groupId: inv.group_id,
      referenceId: inv.id,
      referenceType: 'invoice',
    }).catch(() => null);
    if (!delivery?.success) continue;

    // CC admin at level 2 and beyond — only when there is somewhere to send it.
    // Previously this always "succeeded" into a domain we do not own.
    if (targetLevel >= 2 && !ADMIN_EMAIL) {
      logger.warn('[billing-email] EMAIL_ADMIN unset — overdue notice not copied to staff', {
        invoiceId: inv.id,
        level: targetLevel,
      });
    }
    if (targetLevel >= 2 && ADMIN_EMAIL) {
      await sendTemplatedEmail({
        templateKey,
        to: ADMIN_EMAIL,
        vars: { ...vars, recipientName: `[ADMIN CC] ${inv.recipient_name} <${inv.recipient_email}>` },
        groupId: inv.group_id,
        referenceId: inv.id,
        referenceType: 'invoice',
      }).catch(() => {});
    }

    await withAdminDb(async (db) => {
      const currentLevel = inv.overdue_notice_level ?? 0;

      await db.query(
        `UPDATE invoices
         SET overdue_notice_level = $1, last_reminder_sent_at = NOW()
         WHERE id = $2`,
        [targetLevel, inv.id],
      );

      // Record audit log for overdue notice level change (system-triggered)
      if (currentLevel !== targetLevel) {
        await db.query(
          `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            null, // system-triggered reminder
            'invoice.overdue_notice_escalated',
            'invoice',
            inv.id,
            JSON.stringify({ overdue_notice_level: currentLevel }),
            JSON.stringify({ overdue_notice_level: targetLevel }),
          ],
        );
      }
    }).catch(() => {});
  }
}

// ─── Payment Receipt ───────────────────────────────────────────────────────────

export async function sendReceiptEmail(receiptId: string, copyId?: string): Promise<EmailResult> {
  const { rows } = await withAdminDb((db) =>
    db.query(
      // payer_user_id references members.id directly (no group_members join needed)
      `${INVOICE_RECIPIENT_CTE}
       SELECT pr.*,
              i.invoice_number,
              i.total_amount  AS invoice_amount_due,
              i.paid_amount   AS invoice_amount_paid_total,
              g.name          AS group_name,
              COALESCE(
                CASE WHEN m.email IS NOT NULL THEN m.first_name || ' ' || m.last_name END,
                ac.full_name, g.name
              ) AS recipient_name,
              COALESCE(m.email, ac.email, g.email) AS recipient_email
       FROM payment_receipts pr
       JOIN invoices i ON i.id = pr.invoice_id AND i.group_id=pr.group_id
       JOIN groups   g ON g.id = pr.group_id
       LEFT JOIN members m ON m.id = pr.payer_user_id
       LEFT JOIN LATERAL (SELECT full_name,email FROM admin_contact WHERE group_id=pr.group_id LIMIT 1) ac ON true
       WHERE pr.id = $1`,
      [receiptId],
    ),
  );
  if (!rows.length) return { success: false, provider: 'none', error: 'Receipt not found' };

  const r = rows[0] as ReceiptRow;
  if (!r.recipient_email) {
    return { success: false, provider: 'none', error: 'No recipient email found for this receipt' };
  }

  const invoiceDue = parseFloat(r.invoice_amount_due);
  const invoicePaid = parseFloat(r.invoice_amount_paid_total);
  const balance = Math.max(0, invoiceDue - invoicePaid);

  const attachment = await billingAttachment({
    kind: 'Receipt',
    number: r.receipt_number,
    client: r.group_name,
    metadata: [
      ['Payment date', formatDate(r.payment_date)],
      ['Invoice no.', r.invoice_number],
    ],
    items: [{ description: 'Payment via ' + r.payment_method, amount: Number(r.amount_paid) }],
    totals: [['Amount received', Number(r.amount_paid)]],
  });

  return sendTemplatedEmail({
    templateKey: 'payment_receipt',
    to: r.recipient_email,
    vars: {
      receiptNumber: r.receipt_number,
      recipientName: r.recipient_name,
      invoiceNumber: r.invoice_number,
      amountPaid: formatMoney(parseFloat(r.amount_paid)),
      paymentDate: formatDate(r.payment_date),
      paymentMethod: r.payment_method ?? 'M-Pesa',
      balanceRemaining: balance > 0 ? formatMoney(balance) : '',
    },
    groupId: r.group_id,
    attachments: [attachment],
    referenceId: copyId ?? receiptId,
    referenceType: copyId ? 'receipt_copy' : 'receipt',
  });
}

// ─── Recurring Invoice Processing ─────────────────────────────────────────────

export async function processRecurringInvoices(): Promise<void> {
  const { rows: schedules } = await withAdminDb((db) =>
    db.query('SELECT id FROM invoice_schedules WHERE is_active AND next_run_at <= NOW()'),
  );

  for (const { id } of schedules) {
    try {
      await withAdminDb(async (db) => {
        const {
          rows: [sched],
        } = await db.query(
          `SELECT s.*, m.email AS recipient_email, concat_ws(' ',m.first_name,m.last_name) AS recipient_name
         FROM invoice_schedules s LEFT JOIN members m ON m.id=s.recipient_user_id
         WHERE s.id=$1 AND s.is_active AND s.next_run_at <= now() FOR UPDATE OF s SKIP LOCKED`,
          [id],
        );
        if (!sched) return;
        // Resolve billing_account_id for this group (required by invoices FK)
        const { rows: baRows } = await db.query('SELECT id FROM billing_accounts WHERE group_id=$1', [sched.group_id]);
        if (!baRows[0]) {
          logger.error('[billing] No billing account for group', { groupId: sched.group_id });
          return;
        }
        const billingAccountId = baRows[0].id;

        const result = await db.query(
          `INSERT INTO invoices
             (group_id, billing_account_id, invoice_number,
              invoice_date, due_date,
              subtotal, tax_amount, total_amount, status, notes)
           VALUES (
             $1, $2,
             'INV-' || TO_CHAR(${billingToday}, 'YYYYMMDD') || '-' || SUBSTR(gen_random_uuid()::text, 1, 6),
             ${billingToday},
             (${billingToday} + INTERVAL '30 days')::date,
             $3, 0, $3, 'pending', $4
           )
           RETURNING id, invoice_number, invoice_date::text, due_date`,
          [sched.group_id, billingAccountId, sched.amount, sched.description ?? null],
        );

        // Record audit log for recurring invoice creation (system-triggered)
        if (result.rows[0]) {
          await db.query(
            `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, old_values, new_values)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              null, // system-triggered invoice generation
              'invoice.recurring_created',
              'invoice',
              result.rows[0].id,
              null,
              JSON.stringify({
                group_id: sched.group_id,
                status: 'pending',
                total_amount: sched.amount,
                invoice_date: result.rows[0].invoice_date,
              }),
            ],
          );
        }

        const inv = result.rows[0];

        // Queue the invoice email if a recipient email is known
        if (sched.recipient_email) {
          await insertJob(
            'billing_document',
            {
              kind: 'invoice',
              id: inv.id,
              recipient: { email: sched.recipient_email, name: sched.recipient_name || '' },
            },
            { priority: 5 },
            db,
          );
        }

        const oldNextRunAt = sched.next_run_at;

        await db.query(
          `UPDATE invoice_schedules
           SET next_run_at = next_run_at + (frequency_days || ' days')::interval,
               last_run_at = NOW()
           WHERE id = $1`,
          [sched.id],
        );

        // Record audit log for schedule advancement (system-triggered)
        await db.query(
          `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, old_values, new_values)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            null, // system-triggered schedule update
            'invoice_schedule.advanced',
            'invoice_schedule',
            sched.id,
            JSON.stringify({ next_run_at: oldNextRunAt, last_run_at: null }),
            JSON.stringify({
              next_run_at: new Date(
                new Date(oldNextRunAt).getTime() + sched.frequency_days * 24 * 60 * 60 * 1000,
              ).toISOString(),
              last_run_at: new Date().toISOString(),
            }),
          ],
        );
      });
    } catch (err) {
      logger.error('[billing] Failed to process invoice schedule', { schedId: id, error: err });
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatDate(d: string | Date | null | undefined): string {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Nairobi',
  });
}

function formatMoney(n: number): string {
  return Number(n).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
