import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { env } from '@/lib/env';
import type { TenantContext } from '@/lib/db';
import { ConflictError, ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { controls, requireEnabled, monthStart, singleUsePilot } from './controls';
import { authorize, wallet } from './wallet';
import { calculatePrice } from './pricing';
import { recipientLimit } from './recipients';

import {
  campaignParameter,
  encodeParameter,
  decodeParameter,
  resolveParameters,
  type CampaignParameter,
} from './merge-fields';

const uuid = z.string().uuid();
const quoteSchema = z
  .object({
    templateId: uuid,
    memberIds: z.array(uuid).min(1).max(recipientLimit),
    parameters: z.array(campaignParameter).max(12),
    sponsorId: uuid.optional(),
    scheduledAt: z.string().datetime().optional(),
  })
  .strict();
export interface Recipient {
  id: string;
  phone: string;
}

export async function eligible(
  db: PoolClient,
  group: string,
  ids: string[],
  category: string,
  parameters: CampaignParameter[],
) {
  const { rows } = await db.query(
    `select m.id,m.first_name,m.last_name,m.phone,m.notify_whatsapp,c.phone consent_phone,c.allowed
 from group_members gm join members m on m.id=gm.member_id
 left join lateral(select allowed,phone from communications.consents where group_id=gm.group_id and member_id=m.id and category=$3 order by id desc limit 1)c on true
 where gm.group_id=$1 and m.id=any($2::uuid[]) and m.is_active and gm.is_active and gm.status='active' order by m.id for share of gm,m`,
    [group, ids, category],
  );
  const resolved = new Map<string, string[]>();
  const seen = new Set<string>(),
    recipients: Recipient[] = [];
  const reasons = {
    unavailable: new Set(ids).size - rows.length,
    duplicate: ids.length - new Set(ids).size,
    invalid: 0,
    noConsent: 0,
  };
  for (const m of rows) {
    const phone = safeNormalizePhone(m.phone);
    if (!phone) reasons.invalid++;
    else if (!m.notify_whatsapp || !m.allowed || m.consent_phone !== phone) reasons.noConsent++;
    else if (seen.has(phone)) reasons.duplicate++;
    else {
      const values = resolveParameters(parameters, m);
      if (!values)
        throw new ConflictError(
          'A selected member has a missing or invalid name. Check member details or use fixed text.',
        );
      resolved.set(m.id, values);
      seen.add(phone);
      recipients.push({ id: m.id, phone });
    }
  }
  return { recipients, reasons, resolved };
}

export async function template(db: PoolClient, group: string, id: string) {
  const {
    rows: [t],
  } = await db.query(
    `select * from communications.templates where group_id=$1 and id=$2 and archived_at is null and business_id=$3 and sender_id=$4 for share`,
    [group, id, env.WHATSAPP_BUSINESS_ID, env.WHATSAPP_PHONE_ID],
  );
  if (!t) throw new ConflictError('No active approved template for this sender.');
  if (t.category === 'authentication')
    throw new ConflictError('Authentication templates cannot be used for group campaigns.');
  return t;
}

export async function payer(db: PoolClient, ctx: TenantContext, category: string, sponsorId?: string) {
  if (!sponsorId) return wallet(db, ctx, 'send', true);
  requireEnabled(controls(ctx.groupId).sponsorship);
  const {
    rows: [w],
  } = await db.query(
    `select w.*,s.monthly_limit allocation,s.recipient_limit,s.ends_at,o.name
 from communications.sponsorships s join communications.wallets w on w.id=s.wallet_id
 join organizations o on o.id=s.organization_id and o.is_active
 join organization_group_access a on a.group_id=s.group_id and a.organization_id=s.organization_id
 where s.id=$1 and s.group_id=$2 and s.category=$3 and $4=any(s.roles)
 and a.status='approved' and a.is_active and s.revoked_at is null and now() between s.starts_at and s.ends_at
 and (s.program_id is null or exists(select 1 from funding_programs p where p.organization_id=s.organization_id and p.id=s.program_id and p.status='active' and (p.starts_on is null or p.starts_on<=current_date) and (p.ends_on is null or p.ends_on>=current_date)))
 for update of w for share of a,s`,
    [sponsorId, ctx.groupId, category, ctx.role],
  );
  if (!w || !controls(w.organization_id, 'organization').sponsorship)
    throw new ForbiddenError('Sponsorship unavailable');
  return w;
}

async function capacity(
  db: PoolClient,
  w: Awaited<ReturnType<typeof payer>>,
  quantity: number,
  total: bigint,
  sponsor?: string,
) {
  const {
    rows: [usage],
  } = await db.query(
    `select coalesce(sum(unit_cents),0) monthly,coalesce(sum(unit_cents) filter(where i.created_at>=date_trunc('day',now(),'Africa/Nairobi')),0) daily,
 coalesce(sum(unit_cents) filter(where sponsor_id=$2),0) allocation,count(*) filter(where sponsor_id=$2) recipients
 from communications.intents i join communications.quotes q on q.id=i.quote_id where i.wallet_id=$1 and billing!='released' and i.created_at>=${monthStart}`,
    [w.id, sponsor],
  );
  const remaining = BigInt(w.available) - total;
  const overBudget =
    (w.daily_limit != null && BigInt(usage.daily) + total > BigInt(w.daily_limit)) ||
    (w.monthly_limit != null && BigInt(usage.monthly) + total > BigInt(w.monthly_limit)) ||
    (!!sponsor &&
      (BigInt(usage.allocation) + total > BigInt(w.allocation) ||
        Number(usage.recipients) + quantity > w.recipient_limit));
  return {
    overBudget,
    projected: sponsor ? null : String(remaining),
    shortfall: remaining < 0n ? String(-remaining) : '0',
    funded: w.status === 'active' && remaining >= 0n && !overBudget,
  };
}

export async function quote(db: PoolClient, ctx: TenantContext, input: unknown) {
  await authorize(db, ctx, 'send');
  const flags = controls(ctx.groupId);
  requireEnabled(flags.pricing);
  const p = quoteSchema.parse(input);
  if (p.memberIds.length > 1) await authorize(db, ctx, 'send_bulk');
  if (p.scheduledAt) await authorize(db, ctx, 'schedule');
  const t = await template(db, ctx.groupId, p.templateId);
  if (p.parameters.length !== t.variables.length) throw new ValidationError('Complete every template variable.');
  if (p.scheduledAt)
    requireEnabled(
      flags.schedule && Date.parse(p.scheduledAt) > Date.now() && Date.parse(p.scheduledAt) <= Date.now() + 86400000,
    );
  const { recipients, reasons } = await eligible(db, ctx.groupId, p.memberIds, t.category, p.parameters);
  const quantity = recipients.length;
  if (!quantity)
    throw new ValidationError('No eligible recipients. Check active membership, mobile numbers and category opt-in.');
  const w = await payer(db, ctx, t.category, p.sponsorId);
  if (p.scheduledAt && w.ends_at && Date.parse(p.scheduledAt) >= w.ends_at.getTime())
    throw new ConflictError('Sponsorship ends before dispatch.');
  const {
    rows: [rate],
  } = await db.query(
    `select * from communications.rates where verified and channel='whatsapp' and market='KE' and category=$1 and (organization_id is null or organization_id=$2) and minimum_quantity<=$3 and effective_at<=now() and expires_at>greatest(now(),$4::timestamptz)
 order by organization_id nulls last,minimum_quantity desc,effective_at desc,id limit 1`,
    [t.category, w.organization_id, quantity, p.scheduledAt],
  );
  if (!rate) throw new ConflictError('No verified Kenya rate for this category and date.');
  const { unit, tax, cost } = calculatePrice(rate.rules);
  const total = unit * BigInt(quantity);
  const {
    rows: [row],
  } = await db.query(
    `insert into communications.quotes(group_id,actor,wallet_id,sponsor_id,template_id,rate_id,recipients,parameters,unit_cents,tax_cents,cost_mills,quantity,expires_at,scheduled_at)
 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,least(now()+interval '10 minutes',$13::timestamptz),$14) returning id,expires_at`,
    [
      ctx.groupId,
      ctx.userId,
      w.id,
      p.sponsorId,
      t.id,
      rate.id,
      JSON.stringify(recipients),
      p.parameters.map(encodeParameter),
      unit,
      tax,
      cost,
      quantity,
      rate.expires_at,
      p.scheduledAt,
    ],
  );
  return {
    ...row,
    selected: p.memberIds.length,
    quantity,
    reasons,
    category: t.category,
    template: t.name,
    version: rate.version,
    templateVersion: t.version,
    unit: String(unit),
    tax: String(tax * BigInt(quantity)),
    total: String(total),
    payer: w.name ?? 'Group wallet',
    available: p.sponsorId ? null : w.available,
    reserved: p.sponsorId ? null : w.reserved,
    ...(await capacity(db, w, quantity, total, p.sponsorId)),
  };
}

export async function reserve(db: PoolClient, ctx: TenantContext, input: unknown) {
  await authorize(db, ctx, 'send');
  const { quoteId } = z.object({ quoteId: uuid }).strict().parse(input);
  const {
    rows: [q],
  } = await db.query(
    `select *,expires_at<=clock_timestamp() expired from communications.quotes where id=$1 and group_id=$2 and actor=$3 for update`,
    [quoteId, ctx.groupId, ctx.userId],
  );
  if (!q) throw new ForbiddenError();
  if ((await db.query('select 1 from communications.intents where quote_id=$1 limit 1', [quoteId])).rowCount)
    return { id: quoteId, duplicate: true };
  requireEnabled(q.scheduled_at ? controls(ctx.groupId).schedule : controls(ctx.groupId).dispatch);
  if (q.quantity > 1) await authorize(db, ctx, 'send_bulk');
  if (q.scheduled_at) await authorize(db, ctx, 'schedule');
  if (q.expired) throw new ConflictError('Quote expired. Request a new estimate.');
  const t = await template(db, ctx.groupId, q.template_id);
  const list: Recipient[] = q.recipients;
  const { recipients } = await eligible(
    db,
    ctx.groupId,
    list.map((m) => m.id),
    t.category,
    q.parameters.map(decodeParameter),
  );
  if (
    list.length !== recipients.length ||
    list.some((r, i) => r.phone !== recipients[i].phone || r.id !== recipients[i].id)
  )
    throw new ConflictError('Eligibility changed. Review a new quote.');
  const w = await payer(db, ctx, t.category, q.sponsor_id);
  if (w.id !== q.wallet_id) throw new ForbiddenError();
  // Check again at confirmation under the payer lock. A second quote,
  // release or cancellation must never authorize an additional pilot send.
  if (singleUsePilot()) {
    requireEnabled(
      !q.sponsor_id &&
        !q.scheduled_at &&
        t.category === 'utility' &&
        q.quantity === 1 &&
        BigInt(q.unit_cents) <= 100n &&
        BigInt(q.cost_mills) > 0n &&
        list[0]?.id === process.env.COMMUNICATION_PILOT_RECIPIENT_ID &&
        q.template_id === process.env.COMMUNICATION_PILOT_TEMPLATE_ID,
    );
    if ((await db.query('select 1 from communications.intents where wallet_id=$1 limit 1', [w.id])).rowCount)
      throw new ConflictError('The pilot message has already been reserved.');
  }
  const cap = await capacity(db, w, q.quantity, BigInt(q.unit_cents) * BigInt(q.quantity), q.sponsor_id);
  if (!cap.funded) throw new ConflictError(cap.overBudget ? 'Budget exceeded' : 'Wallet unavailable or underfunded.');
  const hours = z.coerce
    .number()
    .int()
    .min(1)
    .max(720)
    .parse(process.env.COMMUNICATION_REVIEW_HOURS ?? 48);
  await db.query(
    `insert into communications.intents(quote_id,wallet_id,member_id,run_at,deadline)
 select id,wallet_id,(r->>'id')::uuid,coalesce(scheduled_at,now()),coalesce(scheduled_at,now())+make_interval(hours=>$2)
 from communications.quotes cross join lateral jsonb_array_elements(recipients) r where id=$1`,
    [quoteId, hours],
  );
  await db.query(
    `insert into communications.ledger(wallet_id,kind,amount,intent_id,actor)
 select wallet_id,'reserve',$2,id,$3 from communications.intents where quote_id=$1 order by id`,
    [quoteId, q.unit_cents, ctx.userId],
  );
  await db.query(
    `with low as (update communications.wallets set last_alert=now() where id=$1 and available<=threshold and last_alert is null returning group_id,id)
 insert into notifications(group_id,member_id,type,title,body,reference_type,reference_id)
 select low.group_id,gm.member_id,'in_app','Low communications balance','Review the wallet before your next campaign.','communication_wallet',low.id
 from low join group_members gm on gm.group_id=low.group_id and gm.is_active and gm.status='active' and gm.role in ('treasurer','chairperson')`,
    [w.id],
  );
  return { id: quoteId, duplicate: false };
}

export async function saveDraft(db: PoolClient, ctx: TenantContext, input: unknown) {
  await authorize(db, ctx, 'send');
  requireEnabled(controls(ctx.groupId).wallet);
  const p = quoteSchema.omit({ sponsorId: true, scheduledAt: true }).parse(input);
  const t = await template(db, ctx.groupId, p.templateId);
  if (t.variables.length !== p.parameters.length) throw new ValidationError('Complete all fields before saving.');
  const { rows } = await db.query(
    "select member_id from group_members where group_id=$1 and member_id=any($2::uuid[]) and is_active and status='active'",
    [ctx.groupId, p.memberIds],
  );
  if (rows.length !== new Set(p.memberIds).size) throw new ValidationError('Check the recipient list.');
  await db.query(
    `insert into communications.drafts(group_id,actor,template_id,member_ids,parameters,expires_at)
 values($1,$2,$3,$4,$5,now()+interval '24 hours') on conflict(group_id,actor) do update set
 template_id=excluded.template_id,member_ids=excluded.member_ids,parameters=excluded.parameters,expires_at=excluded.expires_at`,
    [ctx.groupId, ctx.userId, t.id, p.memberIds, p.parameters.map(encodeParameter)],
  );
  return { saved: true };
}
