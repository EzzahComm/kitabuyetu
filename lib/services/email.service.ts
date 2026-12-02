import { departmentEmail } from '@/lib/departments';
import { sendEmailWithFallback, type EmailPayload, type EmailResult } from '@/lib/email/provider';
import { renderTemplate, wrapWithBranding, loadBranding } from '@/lib/email/templates/engine';
import { DEFAULT_TEMPLATES } from '@/lib/email/templates/defaults';
import { enqueueJob } from '@/lib/jobs';
import { withAdminDb, withTransaction, type TenantContext } from '@/lib/db';

export interface SendTemplatedOptions {
  templateKey: string;
  to: string | string[];
  vars: Record<string, string | number | boolean | null | undefined>;
  groupId?: string | null;
  userId?: string;
  locale?: string;
  attachments?: EmailPayload['attachments'];
  referenceId?: string;
  referenceType?: string;
  from?: string;
  replyTo?: string;
}

// Send using a named template (DB first, inline fallback)
export async function sendTemplatedEmail(opts: SendTemplatedOptions): Promise<EmailResult> {
  if (
    ['invoice', 'quotation', 'payment_receipt'].includes(opts.templateKey) &&
    !opts.attachments?.some(
      (a) =>
        a.contentType === 'application/pdf' &&
        a.filename.toLowerCase().endsWith('.pdf') &&
        (Buffer.isBuffer(a.content) ? a.content : Buffer.from(a.content, 'base64')).subarray(0, 5).toString() ===
          '%PDF-',
    )
  ) {
    return { success: false, provider: 'none', error: 'Billing documents require a PDF attachment' };
  }
  const fallbackTpl = DEFAULT_TEMPLATES[opts.templateKey];

  const { subject, html } = await renderTemplate(
    opts.templateKey,
    opts.vars,
    opts.groupId ?? null,
    opts.locale ?? 'en',
    fallbackTpl?.body,
    fallbackTpl?.subject,
  ).catch(async () => {
    // If no DB template AND no inline fallback, build a minimal email
    const branding = await loadBranding(opts.groupId ?? null);
    const body = `<p>${JSON.stringify(opts.vars)}</p>`;
    return { subject: String(opts.vars.subject ?? 'Kitabu Yetu'), html: wrapWithBranding(body, branding) };
  });

  const category = categorize(opts.templateKey);
  return sendEmailWithFallback({
    to: opts.to,
    subject,
    html,
    from: opts.from,
    // Replies reach the responsible department. The From address stays the one
    // mailbox the SMTP account is authorised to send as.
    replyTo: opts.replyTo ?? replyToForCategory(category),
    attachments: opts.attachments,
    groupId: opts.groupId ?? undefined,
    userId: opts.userId,
    templateKey: opts.templateKey,
    category,
    referenceId: opts.referenceId,
    referenceType: opts.referenceType,
  });
}

// Queue an email for async delivery (via the email_send job type)
export async function queueEmail(
  opts: SendTemplatedOptions & { delayMs?: number; priority?: 'high' | 'normal' | 'low' },
): Promise<string> {
  const { delayMs, priority, ...payload } = opts;
  const jobPriority = priority === 'high' ? 8 : priority === 'low' ? 2 : 5;
  const id = await enqueueJob('email_send', payload, {
    priority: jobPriority,
    run_at: delayMs ? new Date(Date.now() + delayMs) : undefined,
    max_attempts: 5,
  });
  return id ?? '';
}

// Schedule an email at a specific time (writes to email_schedules table)
export async function scheduleEmail(opts: {
  templateKey: string;
  to: string | string[];
  vars: Record<string, string | number | boolean | null | undefined>;
  groupId?: string | null;
  userId?: string;
  sendAt: Date;
  name?: string;
  referenceId?: string;
  referenceType?: string;
}): Promise<string> {
  const insert = async (db: import('pg').PoolClient) => {
    const result = await db.query<{ id: string }>(
      `INSERT INTO email_schedules
         (group_id, name, template_key, recipient_email, variables,
          schedule_type, next_run_at, is_active, created_by, reference_id, reference_type)
       VALUES ($1,$2,$3,$4,$5,'once',$6,true,$7,$8,$9) RETURNING id`,
      [
        opts.groupId ?? null,
        opts.name ?? opts.templateKey,
        opts.templateKey,
        Array.isArray(opts.to) ? opts.to[0] : opts.to,
        JSON.stringify(opts.vars),
        opts.sendAt.toISOString(),
        opts.userId ?? null,
        opts.referenceId ?? null,
        opts.referenceType ?? null,
      ],
    );

    if (result.rows[0] && opts.groupId) {
      await db.query(
        `INSERT INTO audit_logs (group_id, actor_id, action, resource_type, resource_id, old_values, new_values)
         VALUES ($1, $2, $3, 'email_schedule', $4, NULL, $5)`,
        [
          opts.groupId,
          opts.userId ?? null,
          'email.schedule',
          result.rows[0].id,
          JSON.stringify({
            template_key: opts.templateKey,
            recipient_email: Array.isArray(opts.to) ? opts.to[0] : opts.to,
            schedule_type: 'once',
            next_run_at: opts.sendAt.toISOString(),
            reference_type: opts.referenceType,
          }),
        ],
      );
    }
    return result;
  };

  // Route through the RLS-enforced tenant pool whenever a real group is known
  // — the only current caller (POST /api/v1/email/schedules) always supplies
  // one, taken from a validated tenant JWT. A hypothetical future caller with
  // no group (a platform-level schedule not tied to any tenant) falls back to
  // the admin pool, same as before this change — RLS's group-scoped policy
  // would otherwise reject a NULL group_id row outright.
  const result = opts.groupId
    ? await withTransaction<{ rows: { id: string }[] }>(
        { userId: opts.userId ?? '', groupId: opts.groupId, role: '' } as TenantContext,
        insert,
      )
    : await withAdminDb<{ rows: { id: string }[] }>(insert);

  return result.rows[0].id;
}

// Send a financial report — restricted to treasurer / chairperson roles
export async function sendFinancialReport(opts: {
  to: string;
  subject: string;
  html: string;
  groupId: string;
  userId: string;
  requesterRole: string;
  attachments?: EmailPayload['attachments'];
}): Promise<EmailResult> {
  const allowed = ['treasurer', 'chairperson', 'superadmin', 'organization_coordinator'];
  if (!allowed.includes(opts.requesterRole)) {
    return { success: false, provider: 'denied', error: 'Insufficient role to send financial reports' };
  }

  return sendEmailWithFallback({
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    attachments: opts.attachments,
    groupId: opts.groupId,
    userId: opts.userId,
    category: 'financial_report',
  });
}

// Bulk announcement to all members (queued, not direct)
export async function queueAnnouncement(opts: {
  groupId: string;
  subject: string;
  body: string;
  senderName: string;
  memberEmails: string[];
  memberNames: Record<string, string>;
  userId: string;
}): Promise<void> {
  for (const email of opts.memberEmails) {
    await queueEmail({
      templateKey: 'announcement',
      to: email,
      vars: {
        subject: opts.subject,
        body: opts.body,
        senderName: opts.senderName,
        memberName: opts.memberNames[email] ?? email,
        groupName: opts.groupId,
      },
      groupId: opts.groupId,
      userId: opts.userId,
      priority: 'low',
    });
  }
}

// Categorize template for email_logs.category
/** Department mailbox that should receive replies to mail of this category. */
function replyToForCategory(category: string): string | undefined {
  if (category === 'billing') return departmentEmail('billing');
  if (category === 'auth' || category === 'contact') return departmentEmail('support');
  return undefined;
}

function categorize(key: string): string {
  if (key.startsWith('invoice') || key.startsWith('payment') || key.startsWith('receipt') || key === 'quotation')
    return 'billing';
  if (key.startsWith('loan')) return 'loan';
  if (key.startsWith('contribution')) return 'contribution';
  if (key.startsWith('newsletter')) return 'newsletter';
  if (key.startsWith('contact')) return 'contact';
  if (key === 'welcome' || key === 'otp' || key === 'password_reset' || key === 'group_verification_link')
    return 'auth';
  return 'transactional';
}
