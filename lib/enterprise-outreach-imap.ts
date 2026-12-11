import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';

export type OutreachMailboxMessage = {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string;
  to: string[];
  subject: string;
  text: string;
  receivedAt: Date;
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

/** Receive-only mailbox reader. It never marks, deletes, or sends mail. */
export async function readEnterpriseMailbox(sinceUid = 0, limit = 25): Promise<OutreachMailboxMessage[]> {
  const client = new ImapFlow({
    host: process.env.ENTERPRISE_IMAP_HOST ?? 'mail.kitabuyetu.co.ke',
    port: Number(process.env.ENTERPRISE_IMAP_PORT ?? 993),
    secure: true,
    auth: { user: required('ENTERPRISE_IMAP_USER'), pass: required('ENTERPRISE_IMAP_PASSWORD') },
    logger: false,
  });
  const messages: OutreachMailboxMessage[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = await client.search({ uid: `${Math.max(1, sinceUid + 1)}:*` }, { uid: true });
      if (!uids) return messages;
      for (const uid of uids.slice(0, limit)) {
        const fetched = await client.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        if (!fetched || !fetched.source) continue;
        const parsed = await simpleParser(fetched.source);
        messages.push(toMessage(uid, parsed));
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return messages;
}

function toMessage(uid: number, mail: ParsedMail): OutreachMailboxMessage {
  return {
    uid,
    messageId: mail.messageId ?? null,
    inReplyTo: mail.inReplyTo ?? null,
    references: Array.isArray(mail.references) ? mail.references : mail.references ? [mail.references] : [],
    from: mail.from?.value[0]?.address?.toLowerCase() ?? '',
    to: (mail.to ? (Array.isArray(mail.to) ? mail.to : [mail.to]) : []).flatMap((address) =>
      address.value.map((item) => item.address?.toLowerCase()).filter((item): item is string => Boolean(item)),
    ),
    subject: mail.subject ?? '',
    text: mail.text?.trim() ?? '',
    receivedAt: mail.date ?? new Date(),
  };
}
