import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { UnauthorizedError } from '@/lib/utils/errors';

const Event = z
  .object({ eventId: z.string().uuid(), mailId: z.string().uuid(), outcome: z.enum(['delivered', 'hard_bounce']) })
  .strict();
export function verifyHrEvent(raw: string, at: string, signature: string) {
  const key = process.env.HR_DELIVERY_HMAC_SECRET;
  if (
    !key ||
    key.length < 32 ||
    !/^\d{10}$/.test(at) ||
    Math.abs(Number(at) - Date.now() / 1000) > 300 ||
    !/^[\da-f]{64}$/.test(signature)
  )
    throw new UnauthorizedError();
  const expected = createHmac('sha256', key)
    .update(at + '.' + raw)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) throw new UnauthorizedError();
  return Event.parse(JSON.parse(raw));
}
export async function recordHrDelivery(event: z.infer<typeof Event>) {
  return withAdminDb(async (db) => {
    const { rows } = await db.query(
      `SELECT o.status,o.address_digest FROM hr_mail_outbox o
   WHERE o.id=$1 AND o.last_attempt_at IS NOT NULL FOR UPDATE OF o`,
      [event.mailId],
    );
    if (!rows[0]) return;
    const ins = await db.query(
      'INSERT INTO hr_delivery_events(event_id,mail_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
      [event.eventId, event.mailId],
    );
    if (!ins.rowCount || !['sending', 'needs_review', 'accepted', 'delivered', 'queued'].includes(rows[0].status))
      return;
    const bounce = event.outcome === 'hard_bounce';
    await db.query(
      `UPDATE hr_mail_outbox SET status=$2,updated_at=now(),failure_code=$3,
      provider_message_id=coalesce(provider_message_id,'<'||id||'@kitabuyetu.co.ke>') WHERE id=$1`,
      [event.mailId, bounce ? 'bounced' : 'delivered', bounce ? 'invalid_recipient' : null],
    );
    if (bounce && rows[0].address_digest)
      await db.query('INSERT INTO hr_mail_suppressions(address_digest) VALUES($1) ON CONFLICT DO NOTHING', [
        rows[0].address_digest,
      ]);
    await db.query("INSERT INTO audit_logs(action,resource_type,resource_id) VALUES($1,'hr_mail',$2)", [
      'hr_mail.' + event.outcome,
      event.mailId,
    ]);
  });
}
