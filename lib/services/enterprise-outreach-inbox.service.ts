import { withAdminDb } from '@/lib/db';
import { classifyOutreachReply, type OutreachReplyIntent } from '@/lib/enterprise-outreach-automation';
import type { OutreachMailboxMessage } from '@/lib/enterprise-outreach-imap';

export async function persistEnterpriseOutreachMessages(messages: OutreachMailboxMessage[]) {
  return withAdminDb(async (db) => {
    let inserted = 0;
    for (const message of messages) {
      if (!message.messageId) continue;
      const internal = isInternalSender(message.from);
      const intent: OutreachReplyIntent = classifyOutreachReply(message.text);
      const result = await db.query(
        `INSERT INTO public.enterprise_outreach_inbox_messages
          (message_id, imap_uid, in_reply_to, references_header, sender_email, recipient_emails,
           subject, body_text, received_at, draft_id, intent, processing_status)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $11 THEN NULL ELSE d.id END,$10,
                CASE WHEN $11 THEN 'ignored' WHEN d.id IS NULL THEN 'needs_review' ELSE 'matched' END
           FROM (SELECT $1::text AS message_id) AS incoming
           LEFT JOIN public.enterprise_outreach_drafts d
             ON lower(d.email) = lower($5)
             OR d.subject = $7
         ON CONFLICT (message_id) DO NOTHING`,
        [
          message.messageId,
          message.uid,
          message.inReplyTo,
          message.references,
          message.from,
          message.to,
          message.subject,
          message.text,
          message.receivedAt,
          intent,
          internal,
        ],
      );
      inserted += result.rowCount ?? 0;
    }
    return { inserted };
  });
}

function isInternalSender(sender: string): boolean {
  const email = sender.trim().toLowerCase();
  return email.endsWith('@kitabuyetu.co.ke') || email === 'mailer-daemon' || email === 'postmaster';
}
