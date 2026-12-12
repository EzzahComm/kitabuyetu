import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import type { TenantContext } from '@/lib/db';
import { ConflictError, ForbiddenError, ValidationError } from '@/lib/utils/errors';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { category } from './pricing';
import { controls, permissions, requireEnabled, monthStart } from './controls';

export async function audit(db: PoolClient, actor: string, action: string, target: string, details: unknown = {}) {
  await db.query('insert into communications.audit(actor,action,target,details) values($1,$2,$3,$4)', [
    actor,
    action,
    target,
    JSON.stringify(details),
  ]);
}

export async function authorize(
  db: PoolClient,
  ctx: TenantContext,
  permission: keyof typeof permissions | 'preferences',
) {
  if (ctx.organizationId && !ctx.groupId) {
    const found = await db.query(
      `select 1 from organization_members om join organizations o on o.id=om.organization_id and o.is_active
 join members m on m.id=om.member_id and m.is_active where om.organization_id=$1 and om.member_id=$2
 and om.status='active' and om.org_role='lead' and m.platform_role='organization_coordinator' for share of om`,
      [ctx.organizationId, ctx.userId],
    );
    if (!found.rowCount || permission === 'send' || permission === 'preferences') throw new ForbiddenError();
    return;
  }
  const found = await db.query(
    `select 1 from group_members gm join groups g on g.id=gm.group_id and g.is_active and g.suspended_at is null
 join members m on m.id=gm.member_id and m.is_active where gm.group_id=$1 and gm.member_id=$2 and gm.is_active and gm.status='active' and gm.role=$3 for share of gm`,
    [ctx.groupId, ctx.userId, ctx.role],
  );
  if (!found.rowCount || (permission !== 'preferences' && !permissions[permission].includes(ctx.role)))
    throw new ForbiddenError();
}

export async function wallet(db: PoolClient, ctx: TenantContext, permission: keyof typeof permissions, lock = false) {
  await authorize(db, ctx, permission);
  const column = ctx.groupId ? 'group_id' : 'organization_id';
  const owner = ctx.groupId || ctx.organizationId!;
  requireEnabled(controls(owner).wallet);
  await db.query(`insert into communications.wallets(${column}) values($1) on conflict (${column}) do nothing`, [
    owner,
  ]);
  const {
    rows: [w],
  } = await db.query(`select * from communications.wallets where ${column}=$1 ${lock ? 'for update' : ''}`, [owner]);
  return w;
}

export async function preferences(db: PoolClient, ctx: TenantContext, input?: unknown) {
  await authorize(db, ctx, 'preferences');
  const {
    rows: [profile],
  } = await db.query('select phone,notify_whatsapp from members where id=$1 for share', [ctx.userId]);
  const phone = safeNormalizePhone(profile.phone);
  if (input !== undefined) {
    const p = z.object({ category, allowed: z.boolean() }).strict().parse(input);
    if (!phone || (p.allowed && !profile.notify_whatsapp))
      throw new ValidationError('Check your mobile number and WhatsApp preference in your profile.');
    await db.query(
      `insert into communications.consents(group_id,member_id,phone,category,allowed,source) values ($1,$2,$3,$4,$5,'member_settings')`,
      [ctx.groupId, ctx.userId, phone, p.category, p.allowed],
    );
  }
  const consents = (
    await db.query(
      `select distinct on(category) category,allowed and phone=$3 and $4 as allowed from communications.consents where group_id=$1 and member_id=$2 order by category,id desc`,
      [ctx.groupId, ctx.userId, phone, profile.notify_whatsapp],
    )
  ).rows;
  return {
    consents,
    canView: permissions.view.includes(ctx.role),
    canSend: permissions.send.includes(ctx.role),
    canBudget: permissions.budget.includes(ctx.role),
    flags: controls(ctx.groupId),
  };
}

export async function budget(db: PoolClient, ctx: TenantContext, input: unknown) {
  const cents = z.number().int().nonnegative().max(1000000000);
  const p = z
    .object({ daily: cents, monthly: cents, threshold: cents, preferred: cents.min(10000) })
    .strict()
    .parse(input);
  const w = await wallet(db, ctx, 'budget', true);
  await db.query(
    'update communications.wallets set daily_limit=$2,monthly_limit=$3,threshold=$4,preferred=$5,updated_at=now(),version=version+1 where id=$1',
    [w.id, p.daily, p.monthly, p.threshold, p.preferred],
  );
  await audit(db, ctx.userId, 'budget', w.id, p);
  return { saved: true };
}

export async function overview(db: PoolClient, ctx: TenantContext) {
  const w = await wallet(db, ctx, 'view');
  const org = !ctx.groupId;
  const flags = controls(ctx.groupId || ctx.organizationId!);
  const finance = org || permissions.statement.includes(ctx.role);
  const query = async (sql: string, id = w.id) => (await db.query(sql, [id])).rows;
  const [stats] = await query(`select count(*) filter(where dispatch in ('delivered','read')) delivered,
 count(*) filter(where dispatch='failed') failed,count(*) filter(where dispatch='queued') queued,
 count(*) filter(where billing='review') review from communications.intents where wallet_id=$1 and created_at>=${monthStart}`);
  const [spend] = await query(
    `select coalesce(sum(case kind when 'charge' then amount when 'reverse' then -amount end),0) spent from communications.ledger where wallet_id=$1 and created_at>=${monthStart}`,
  );
  const statement = finance
    ? await query(
        `select id,kind,amount,tax,available_after,reserved_after,created_at,coalesce(intent_id,topup_id,adjustment_id) reference from communications.ledger where wallet_id=$1 order by id desc limit 50`,
      )
    : [];
  const payments = (
    await db.query(
      `select id,state,cents,receipt,created_at from communications.topups where wallet_id=$1 and ($2 or actor=$3) order by created_at desc limit 20`,
      [w.id, finance, ctx.userId],
    )
  ).rows;
  const sponsors = flags.sponsorship
    ? await query(
        `select s.id,s.group_id,g.name as beneficiary,o.name as sponsor,s.category,s.ends_at,s.monthly_limit,
 s.monthly_limit-coalesce((select sum(q.unit_cents) from communications.intents i join communications.quotes q on q.id=i.quote_id where q.sponsor_id=s.id and i.billing!='released' and i.created_at>=${monthStart}),0) remaining
 from communications.sponsorships s join groups g on g.id=s.group_id join organizations o on o.id=s.organization_id
 join organization_group_access a on a.group_id=s.group_id and a.organization_id=s.organization_id and a.is_active and a.status='approved'
 where s.${org ? 'organization_id' : 'group_id'}=$1 and s.revoked_at is null and now() between s.starts_at and s.ends_at order by priority desc`,
        ctx.groupId || ctx.organizationId,
      )
    : [];
  const templates = org
    ? []
    : await query(
        `select id,name,category,body,language,variables,version from communications.templates where group_id=$1 and archived_at is null order by name`,
        ctx.groupId,
      );
  const members =
    org || !permissions.send.includes(ctx.role)
      ? []
      : await query(
          `select m.id,concat_ws(' ',m.first_name,m.last_name) as name from group_members gm join members m on m.id=gm.member_id where gm.group_id=$1 and gm.is_active and gm.status='active' and m.is_active order by name,m.id limit 1000`,
          ctx.groupId,
        );
  const sms = org
    ? null
    : (await query('select sms_credits,sms_allowance_used from billing_accounts where group_id=$1', ctx.groupId))[0];
  const campaigns = org
    ? []
    : await query(
        `select q.id,t.name,q.quantity,q.created_at,q.scheduled_at,count(*) filter(where i.billing='charged') charged,count(*) filter(where i.billing='released') released,count(*) filter(where i.dispatch='queued') queued from communications.quotes q join communications.templates t on t.id=q.template_id join communications.intents i on i.quote_id=q.id where q.group_id=$1 group by q.id,t.name order by q.created_at desc limit 20`,
        ctx.groupId,
      );
  return {
    wallet: w,
    stats: { ...stats, ...spend },
    payments,
    statement,
    sponsors,
    templates,
    members,
    sms,
    flags,
    campaigns,
  };
}

export async function sponsor(db: PoolClient, ctx: TenantContext, input: unknown) {
  const w = await wallet(db, ctx, 'budget', true);
  requireEnabled(controls(w.organization_id).sponsorship);
  const p = z
    .object({
      groupId: z.string().uuid(),
      programId: z.string().uuid().optional(),
      category,
      monthly: z.number().int().positive().max(1000000000),
      recipients: z.number().int().min(1).max(1000000),
      ends: z.string().datetime(),
      roles: z.array(z.enum(['secretary', 'chairperson'])).min(1),
      priority: z.number().int().min(0).max(100),
    })
    .strict()
    .parse(input);
  const {
    rows: [row],
  } = await db.query(
    `insert into communications.sponsorships(wallet_id,organization_id,group_id,program_id,category,monthly_limit,recipient_limit,ends_at,roles,priority,approved_by)
 select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11 from organization_group_access a
 where organization_id=$2 and group_id=$3 and is_active and status='approved' and $8::timestamptz>now()
 and ($4::uuid is null or exists(select 1 from funding_programs where organization_id=$2 and id=$4 and status='active')) returning id`,
    [
      w.id,
      ctx.organizationId,
      p.groupId,
      p.programId,
      p.category,
      p.monthly,
      p.recipients,
      p.ends,
      p.roles,
      p.priority,
      ctx.userId,
    ],
  );
  if (!row) throw new ConflictError('Check the approved group link, program and expiry.');
  await audit(db, ctx.userId, 'sponsor', row.id, p);
  return row;
}
