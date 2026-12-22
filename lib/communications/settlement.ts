import { isWhatsAppOptOut } from '@/lib/communications/opt-out';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { ConflictError } from '@/lib/utils/errors';
import { z } from 'zod/v3';

export interface Status {
  id: string;
  recipient_id: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  timestamp: string;
  biz_opaque_callback_data?: string;
  pricing?: { category?: string; type?: string; billable?: boolean };
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function outcome(event: Status, category: string) {
  const p = event.pricing;
  if (event.status === 'failed') return p?.billable === true || p?.type === 'regular' ? 'review' : 'release';
  if (event.status !== 'delivered') return 'pending';
  if (!p || p.category?.toLowerCase() !== category) return 'review';
  if (p.type === 'regular' && p.billable !== false) return 'charge';
  if (['free_customer_service', 'free_entry_point', 'free_tier'].includes(p.type ?? '') && p.billable !== true)
    return 'release';
  return 'review';
}

export async function settle(db: PoolClient, id: string, kind: 'release' | 'charge', reason: string, actor?: string) {
  const {
    rows: [i],
  } = await db.query(
    `select i.wallet_id,i.billing,q.unit_cents,q.tax_cents,q.cost_mills
 from communications.intents i join communications.quotes q on q.id=i.quote_id where i.id=$1 for update of i`,
    [id],
  );
  if (!i || !['reserved', 'review'].includes(i.billing)) throw new ConflictError('Reservation is no longer open.');
  await db.query(
    `insert into communications.ledger(wallet_id,kind,amount,tax,cost_mills,intent_id,reason,actor)
 values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      i.wallet_id,
      kind,
      i.unit_cents,
      kind === 'charge' ? i.tax_cents : 0,
      kind === 'charge' ? i.cost_mills : 0,
      id,
      reason,
      actor,
    ],
  );
  await db.query('update communications.intents set billing=$2,settled_at=now() where id=$1', [
    id,
    kind === 'release' ? 'released' : 'charged',
  ]);
}

export async function recordStatus(event: Status, business: string, sender: string) {
  const phone = safeNormalizePhone(event.recipient_id);
  if (!phone) return;
  const opaque = z.string().uuid().safeParse(event.biz_opaque_callback_data);
  const key = hash(JSON.stringify([business, sender, event.id, event.status, event.timestamp, phone, event.pricing]));
  await withAdminDb(async (db) => {
    const inserted = await db.query(
      `insert into communications.events(event_key,provider_id,sender_id,business_id,kind,pricing_type,category,occurred_at,recipient_hash)
 values($1,$2,$3,$4,$5,$6,$7,to_timestamp($8),$9) on conflict do nothing`,
      [
        key,
        event.id,
        sender,
        business,
        event.status,
        event.pricing?.type,
        event.pricing?.category,
        event.timestamp,
        hash(phone),
      ],
    );
    if (!inserted.rowCount) return;
    const {
      rows: [i],
    } = await db.query(
      `select i.*,t.category from communications.intents i join communications.quotes q on q.id=i.quote_id join communications.templates t on t.id=q.template_id
 where (i.provider_id=$1 or (i.provider_id is null and i.id=$2 and i.dispatch in ('dispatching','unknown')))
 and ($2::uuid is null or i.id=$2) and t.business_id=$3 and t.sender_id=$4 and exists(select 1 from jsonb_array_elements(q.recipients) r where r->>'id'=i.member_id::text and r->>'phone'=$5)
 for update of i`,
      [event.id, opaque.success ? opaque.data : null, business, sender, phone],
    );
    if (!i) return;
    let result = outcome(event, i.category);
    const proof = ['read', 'delivered'].includes(i.dispatch);
    if (proof && event.status === 'failed') result = 'review';
    if (i.message_id)
      await db.query('update whatsapp_messages set wa_message_id=$2 where id=$1 and wa_message_id is null', [
        i.message_id,
        event.id,
      ]);
    const stale = (proof && event.status !== 'read') || (i.dispatch === 'failed' && event.status === 'sent');
    await db.query(`update communications.intents set provider_id=$2,dispatch=$3 where id=$1`, [
      i.id,
      event.id,
      stale ? i.dispatch : event.status,
    ]);
    if (['charged', 'released'].includes(i.billing)) {
      result =
        (result === 'charge' && i.billing === 'released') ||
        (result === 'release' && i.billing === 'charged') ||
        result === 'review'
          ? 'review'
          : 'pending';
    } else if (result === 'charge' || result === 'release') {
      await settle(db, i.id, result, key);
    } else if (result === 'review') {
      await db.query("update communications.intents set billing='review' where id=$1", [i.id]);
    }
    await db.query('update communications.events set intent_id=$2,resolution=$3 where event_key=$1', [
      key,
      i.id,
      result,
    ]);
  });
}

export async function inbound(value: unknown, sender: string) {
  const parsed = z
    .object({
      id: z.string().min(1).max(200),
      from: z.string(),
      type: z.string().max(30),
      context: z.object({ id: z.string() }).optional(),
      text: z.object({ body: z.string() }).optional(),
    })
    .safeParse(value);
  if (!parsed.success) return;
  const { id, from, type, context } = parsed.data,
    phone = safeNormalizePhone(from);
  if (!phone) return;
  await withAdminDb(async (db) => {
    // Only a reply to a known outbound message can establish a group.
    const {
      rows: [candidate],
    } = await db.query(
      `select q.group_id,i.member_id,m.phone as current_phone from communications.intents i join communications.quotes q on q.id=i.quote_id
 join communications.templates t on t.id=q.template_id join members m on m.id=i.member_id and m.is_active
 join group_members gm on gm.group_id=q.group_id and gm.member_id=i.member_id and gm.is_active and gm.status='active'
 where i.provider_id=$1 and t.sender_id=$2
 and exists(select 1 from jsonb_array_elements(q.recipients) r where r->>'id'=i.member_id::text and r->>'phone'=$3)`,
      [context?.id, sender, phone],
    );
    const match = candidate && safeNormalizePhone(candidate.current_phone) === phone ? candidate : null;
    const inserted = await db.query(
      'insert into communications.inbox(provider_id,sender_id,phone_hash,group_id,member_id,kind) values($1,$2,$3,$4,$5,$6) on conflict do nothing',
      [id, sender, hash(phone), match?.group_id, match?.member_id, type],
    );
    if (!inserted.rowCount) return;
    if (isWhatsAppOptOut(value)) {
      await db.query(
        `insert into communications.consents(group_id,member_id,phone,category,allowed,source)
 select distinct group_id,member_id,phone,category,false,'sender_stop' from communications.consents where phone=$1`,
        [phone],
      );
    }
  });
}
