import { inSubscriptionWindow } from '@/lib/billing/subscription-window';
import { decodeParameter } from './merge-fields';
import { withAdminDb, type TenantContext } from '@/lib/db';
import type { PoolClient } from 'pg';
import { sendApprovedTemplate, type TemplateRequest } from '@/lib/integrations/whatsapp-client';
import { ConflictError, ForbiddenError } from '@/lib/utils/errors';
import { authorize } from './wallet';
import { controls, requireEnabled, singleUsePilot } from './controls';
import { eligible, payer, template, type Recipient } from './quotes';
import { settle } from './settlement';

export async function cancel(db: PoolClient, ctx: TenantContext, id: string) {
  await authorize(db, ctx, 'send');
  const { rows } = await db.query(
    `select i.id from communications.intents i join communications.quotes q on q.id=i.quote_id
 where q.group_id=$1 and q.id=$2 and (q.actor=$3 or $4='chairperson') and dispatch='queued' order by i.id for update of i`,
    [ctx.groupId, id, ctx.userId, ctx.role],
  );
  for (const item of rows) await cancelOne(db, item.id, 'Cancelled by officer', ctx.userId);
  return { cancelled: rows.length };
}
async function cancelOne(db: PoolClient, id: string, reason: string, actor?: string) {
  await settle(db, id, 'release', reason, actor);
  await db.query("update communications.intents set dispatch='cancelled' where id=$1", [id]);
}
async function claim(): Promise<TemplateRequest | false | null> {
  return withAdminDb(async (db) => {
    const {
      rows: [i],
    } =
      await db.query(`select i.id,i.wallet_id,i.member_id,q.group_id,q.actor,q.scheduled_at,q.parameters,q.template_id,q.sponsor_id,
 gm.role,q.quantity,q.unit_cents,q.cost_mills,q.recipients,r.expires_at,i.deadline,
 exists(select 1 from subscriptions s join groups g on g.id=s.group_id where s.group_id=q.group_id
 and s.status in ('active','trial') AND ${inSubscriptionWindow}
 and ((s.product='kitabu_yetu' and (g.workspace_modules is null or 'outreach'=any(g.workspace_modules)))
 or (s.product in ('kitabu_yetu','welfare_yetu') and (g.workspace_modules is null or 'welfare'=any(g.workspace_modules))
 and exists(select 1 from welfare_reminder_claims wc join welfare_schemes ws on ws.id=wc.scheme_id
 where wc.quote_id=q.id and ws.group_id=q.group_id and ws.reminder_actor=q.actor and ws.reminder_channel='whatsapp' and ws.reminder_template=q.template_id)))) entitled
 from communications.intents i join communications.quotes q on q.id=i.quote_id
 join communications.rates r on r.id=q.rate_id join group_members gm on gm.group_id=q.group_id and gm.member_id=q.actor
 where i.dispatch='queued' and i.billing='reserved' and i.run_at<=now() order by i.run_at,i.id limit 1 for update of i skip locked`);
    if (!i) return null;
    const ctx = { userId: i.actor, groupId: i.group_id, role: i.role },
      flags = controls(i.group_id);
    try {
      requireEnabled(
        i.entitled &&
          i.deadline.getTime() > Date.now() &&
          flags.dispatch &&
          (!i.scheduled_at || flags.schedule) &&
          i.expires_at.getTime() > Date.now(),
      );
      await authorize(db, ctx, 'send');
      if (i.quantity > 1) await authorize(db, ctx, 'send_bulk');
      if (i.scheduled_at) await authorize(db, ctx, 'schedule');
      const t = await template(db, i.group_id, i.template_id);
      if (singleUsePilot()) {
        requireEnabled(
          !i.sponsor_id &&
            !i.scheduled_at &&
            i.quantity === 1 &&
            t.category === 'utility' &&
            BigInt(i.unit_cents) <= 100n &&
            BigInt(i.cost_mills) > 0n &&
            i.member_id === process.env.COMMUNICATION_PILOT_RECIPIENT_ID &&
            i.template_id === process.env.COMMUNICATION_PILOT_TEMPLATE_ID,
        );
      }
      const {
        recipients: [r],
        resolved,
      } = await eligible(db, i.group_id, [i.member_id], t.category, i.parameters.map(decodeParameter));
      requireEnabled(!!r && (i.recipients as Recipient[]).some((p) => p.id === r.id && p.phone === r.phone));
      const parameters = resolved.get(i.member_id);
      if (!parameters || parameters.length !== t.variables.length)
        throw new ConflictError('Template parameters changed.');
      const w = await payer(db, ctx, t.category, i.sponsor_id);
      requireEnabled(w.id === i.wallet_id && w.status === 'active');
      const {
        rows: [msg],
      } = await db.query(
        `insert into whatsapp_messages(group_id,member_id,direction,to_phone,message_type,template_name,sent_by)
 values($1,$2,'outbound',$3,'template',$4,$5) returning id`,
        [i.group_id, i.member_id, r.phone, t.name, i.actor],
      );
      await db.query(
        "update communications.intents set dispatch='dispatching',message_id=$2,attempted_at=now() where id=$1",
        [i.id, msg.id],
      );
      return { to: r.phone, name: t.name, language: t.language, parameters, intent: i.id };
    } catch (e) {
      if (!(e instanceof ForbiddenError || e instanceof ConflictError)) throw e;
      await cancelOne(db, i.id, 'Dispatch eligibility changed');
      return false;
    }
  });
}

export async function dispatchOne() {
  const input = await claim();
  if (!input) return input !== null;
  const response = await sendApprovedTemplate(input);
  await withAdminDb(async (db) => {
    const {
      rows: [i],
    } = await db.query('select * from communications.intents where id=$1 for update', [input.intent]);
    if (i.dispatch !== 'dispatching') {
      if (response.status === 'accepted' && i.provider_id !== response.id)
        throw new ConflictError('Provider identity conflict');
      return;
    }
    const rejected = response.status === 'rejected';
    const provider = response.status === 'accepted' ? response.id : null;
    await db.query(
      `update communications.intents set dispatch=$2,provider_id=$3,billing=case when $2='unknown' then 'review' else billing end where id=$1`,
      [i.id, rejected ? 'failed' : response.status, provider],
    );
    await db.query(
      `update whatsapp_messages set wa_message_id=$2,status=case when $3 then 'failed'::whatsapp_message_status else status end where id=$1`,
      [i.message_id, provider, rejected],
    );
    if (rejected) await settle(db, i.id, 'release', 'Provider rejected request');
  });
  return true;
}

export async function runCommunicationsBatch() {
  const until = Date.now() + 30000;
  await withAdminDb(async (db) => {
    await db.query('delete from communications.drafts where expires_at<=now()');
    await db.query(
      `update communications.intents set billing='review',dispatch=case when dispatch='dispatching' then 'unknown' else dispatch end where billing='reserved' and dispatch!='queued' and (deadline<=now() or (dispatch='dispatching' and attempted_at<now()-interval '5 minutes'))`,
    );
    await db.query(
      `update communications.topups set state='reconciliation_required',updated_at=now() where state in ('initiated','pending') and created_at<now()-interval '15 minutes'`,
    );
  });
  for (let n = 0; n < 40 && Date.now() < until; n++) {
    const more = await Promise.all([dispatchOne(), dispatchOne(), dispatchOne(), dispatchOne()]);
    if (!more.some(Boolean)) break;
  }
}
