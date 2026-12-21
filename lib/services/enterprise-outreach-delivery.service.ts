import nodemailer from 'nodemailer';
import { withAdminDb } from '@/lib/db';
import { OUTREACH_OPTOUT, OUTREACH_SENDER, OUTREACH_SIGNATURE, type OutreachDraft } from '@/lib/enterprise-outreach';

const DAILY_LIMIT = 10;

// Shared with approval so a suppressed address cannot be added to the queue.
export const OUTREACH_SUPPRESSED = `EXISTS (
  SELECT 1 FROM public.enterprise_outreach_inbox_messages AS inbox
  WHERE inbox.sender_email = draft.email AND inbox.intent IN ('unsubscribe', 'wrong_contact')
)`;

export function outreachDeliveryEnabled() {
  return process.env.ENTERPRISE_OUTREACH_SEND_ENABLED === 'true' && Boolean(process.env.ENTERPRISE_SMTP_PASSWORD);
}

function createEnterpriseTransport(password: string) {
  return nodemailer.createTransport({
    host: 'mail.kitabuyetu.co.ke',
    port: 465,
    secure: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: OUTREACH_SENDER.address, pass: password },
    connectionTimeout: 3500,
    greetingTimeout: 3500,
    socketTimeout: 6000,
  });
}

/** Operations-only diagnostic. The queue payload cannot change the recipient or message. */
export async function verifyEnterpriseMailbox(jobId: string) {
  const password = process.env.ENTERPRISE_SMTP_PASSWORD;
  if (!password) throw new Error('Enterprise SMTP is not configured');
  try {
    const transport = createEnterpriseTransport(password);
    const result = await transport.sendMail({
      from: OUTREACH_SENDER,
      to: OUTREACH_SENDER.address,
      subject: `Kitabu Yetu internal Enterprise mailbox test ${jobId}`,
      text: 'Internal operations test only. No prospect was contacted. No reply is required.',
      messageId: `<enterprise-mailbox-test-${jobId}@kitabuyetu.co.ke>`,
    });
    if (!result.accepted.length) throw new Error('Recipient not accepted');
    return { messageId: result.messageId };
  } catch {
    throw new Error('Enterprise SMTP did not confirm acceptance of the internal message');
  }
}

export async function hasQueuedOutreach() {
  if (!outreachDeliveryEnabled()) return false;
  return withAdminDb(async (db) => {
    const { rowCount } = await db.query(
      "SELECT 1 FROM public.enterprise_outreach_drafts WHERE delivery_status = 'queued' LIMIT 1",
    );
    return Boolean(rowCount);
  });
}

export async function drainApprovedEnterpriseOutreach() {
  const password = process.env.ENTERPRISE_SMTP_PASSWORD;
  if (!outreachDeliveryEnabled() || !password) return { processed: 0 };
  const draft = await withAdminDb(async (db) => {
    // Serialize the daily limit across overlapping workers. The claim commits before SMTP.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('enterprise_outreach_delivery_budget'))");
    await db.query(`UPDATE public.enterprise_outreach_drafts AS draft SET delivery_status = 'blocked'
      WHERE delivery_status = 'queued' AND (eligibility <> 'eligible' OR ${OUTREACH_SUPPRESSED})`);
    const { rows } = await db.query<Pick<OutreachDraft, 'id' | 'email' | 'subject' | 'body'>>(
      `UPDATE public.enterprise_outreach_drafts AS draft
          SET delivery_status = 'sending', delivery_attempted_at = now()
        WHERE id = (
          SELECT id FROM public.enterprise_outreach_drafts
           WHERE delivery_status = 'queued' AND eligibility = 'eligible'
           ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
        )
          AND (SELECT count(*) FROM public.enterprise_outreach_drafts
                WHERE delivery_attempted_at >= now() - interval '24 hours') < $1
        RETURNING id, email, subject, body`,
      [DAILY_LIMIT],
    );
    return rows[0];
  });
  if (!draft) return { processed: 0 };

  const stillEligible = await withAdminDb(async (db) => {
    const { rowCount } = await db.query(
      `SELECT 1 FROM public.enterprise_outreach_drafts AS draft
        WHERE id = $1 AND delivery_status = 'sending' AND eligibility = 'eligible' AND NOT ${OUTREACH_SUPPRESSED}`,
      [draft.id],
    );
    return Boolean(rowCount);
  });
  let status = 'blocked';
  let messageId: string | null = null;
  if (stillEligible) {
    try {
      const transport = createEnterpriseTransport(password);
      const result = await transport.sendMail({
        from: OUTREACH_SENDER,
        to: { name: '', address: draft.email },
        replyTo: OUTREACH_SENDER.address,
        subject: draft.subject,
        text: `${draft.body}\n\n${OUTREACH_SIGNATURE}\n\n${OUTREACH_OPTOUT}`,
        messageId: `<outreach-${draft.id}@kitabuyetu.co.ke>`,
      });
      if (!result.accepted.length) throw new Error('Recipient was not accepted');
      messageId = result.messageId;
      status = 'sent';
    } catch {
      // SMTP errors may occur after acceptance. Never automatically resend an uncertain delivery.
      status = 'needs_attention';
    }
  }
  await withAdminDb((db) =>
    db.query(
      `UPDATE public.enterprise_outreach_drafts SET delivery_status = $2, delivery_message_id = $3
        WHERE id = $1 AND delivery_status = 'sending'`,
      [draft.id, status, messageId],
    ),
  );
  return { processed: 1, status };
}
