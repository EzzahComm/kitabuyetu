import { createHash } from 'node:crypto';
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

export type OutreachMailboxBatch = {
  mailboxKey: string;
  lastUid: number;
  messages: OutreachMailboxMessage[];
};

/** Receive-only mailbox reader. It never marks, deletes, or sends mail. */
export async function readEnterpriseMailbox(
  loadCursor: (mailboxKey: string) => Promise<number>,
  limit = 25,
): Promise<OutreachMailboxBatch> {
  const host = process.env.ENTERPRISE_IMAP_HOST ?? 'mail.kitabuyetu.co.ke';
  const port = Number(process.env.ENTERPRISE_IMAP_PORT ?? 993);
  const user = required('ENTERPRISE_IMAP_USER');
  const inbox = 'INBOX';
  const client = new ImapFlow({
    host,
    port,
    secure: true,
    auth: { user, pass: required('ENTERPRISE_IMAP_PASSWORD') },
    logger: false,
  });

  await client.connect();
  try {
    const lock = await client.getMailboxLock(inbox, { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox || !mailbox.uidValidity) throw new Error('Enterprise mailbox did not report UIDVALIDITY');
      const mailboxKey = createHash('sha256')
        .update(JSON.stringify([host.toLowerCase(), port, user, inbox, String(mailbox.uidValidity)]))
        .digest('hex');
      const afterUid = await loadCursor(mailboxKey);
      const batch: OutreachMailboxBatch = { mailboxKey, lastUid: 0, messages: [] };
      if (mailbox.uidNext <= afterUid + 1) return batch;
      // An explicit upper bound avoids IMAP reversing an empty range ending in '*'.
      const uids = await client.search({ uid: `${afterUid + 1}:${mailbox.uidNext - 1}` }, { uid: true });
      if (!uids) return batch;
      const nextUids = uids
        .filter((uid) => uid > afterUid)
        .sort((a, b) => a - b)
        .slice(0, limit);

      for (const uid of nextUids) {
        const fetched = await client.fetchOne(uid, { source: true }, { uid: true });
        // A UID expunged since SEARCH can be skipped. An incomplete fetch must be retried.
        if (fetched) {
          if (!fetched.source) throw new Error(`Enterprise mailbox source missing for UID ${uid}`);
          batch.messages.push(toMessage(uid, await simpleParser(fetched.source)));
        }
        batch.lastUid = uid;
      }
      return batch;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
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
