import { withAdminDb } from '@/lib/db';
import { classifyOutreachReply, type OutreachReplyIntent } from '@/lib/enterprise-outreach-automation';
import { readEnterpriseMailbox } from '@/lib/enterprise-outreach-imap';

export async function syncEnterpriseOutreachInbox() {
  const batch = await readEnterpriseMailbox((mailboxKey) =>
    withAdminDb(async (db) => {
      const result = await db.query<{ last_uid: string }>(
        'SELECT last_uid FROM public.enterprise_outreach_mailbox_cursors WHERE mailbox_key = $1',
        [mailboxKey],
      );
      return Number(result.rows[0]?.last_uid ?? 0);
    }),
  );

  if (batch.lastUid === 0) return { inserted: 0 };
  return withAdminDb(async (db) => {
    let inserted = 0;
    for (const message of batch.messages) {
      const sender = message.from.trim().toLowerCase();
      const internal = isInternalSender(sender);
      const intent: OutreachReplyIntent = classifyOutreachReply(message.text);
      const result = await db.query(
        `INSERT INTO public.enterprise_outreach_inbox_messages
          (message_id, imap_uid, in_reply_to, references_header, sender_email, recipient_emails,
           subject, body_text, received_at, draft_id, intent, processing_status)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,d.id,$10,
                CASE WHEN $11 THEN 'ignored' WHEN d.id IS NULL THEN 'needs_review' ELSE 'matched' END
           FROM (VALUES ($5::text)) AS incoming(sender)
           LEFT JOIN public.enterprise_outreach_drafts d ON NOT $11 AND d.email = incoming.sender
         ON CONFLICT (message_id) DO NOTHING`,
        [
          message.messageId || `imap:${batch.mailboxKey}:${message.uid}`,
          message.uid,
          message.inReplyTo,
          message.references,
          sender,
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
    await db.query(
      `INSERT INTO public.enterprise_outreach_mailbox_cursors AS cursor (mailbox_key, last_uid)
       VALUES ($1, $2)
       ON CONFLICT (mailbox_key) DO UPDATE SET last_uid = EXCLUDED.last_uid
       WHERE cursor.last_uid < EXCLUDED.last_uid`,
      [batch.mailboxKey, batch.lastUid],
    );
    return { inserted };
  });
}

function isInternalSender(sender: string): boolean {
  return sender.endsWith('@kitabuyetu.co.ke') || sender === 'mailer-daemon' || sender === 'postmaster';
}
