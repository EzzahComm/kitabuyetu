import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { env } from '@/lib/env';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import { pricingRules, category, calculatePrice } from './pricing';
import { audit } from './wallet';
import { settle } from './settlement';
import { groupReadiness } from './readiness';
import { groupRollout, monthStart } from './controls';

const uuid = z.string().uuid(),
  date = z.string().datetime(),
  reason = z.string().trim().min(8).max(250);
const price = z
  .object({
    version: z.string().trim().min(1).max(60),
    organizationId: uuid.optional(),
    category: category.or(z.literal('service')),
    minimumQuantity: z.number().int().positive().max(1000).default(1),
    rules: pricingRules,
    effectiveAt: date,
    expiresAt: date,
    verified: z.literal(true),
  })
  .strict();
const approved = z
  .object({
    groupId: uuid.optional(),
    groupIds: z.array(uuid).min(1).max(500).optional(),
    providerId: z.string().regex(/^\d{1,30}$/),
    name: z.string().regex(/^[a-z0-9_]{1,80}$/),
    language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/),
    category: z.enum(['utility', 'marketing']),
    version: z.number().int().positive(),
    purpose: reason,
    variables: z.array(z.string().min(1).max(50)).max(12),
    body: z.string().trim().min(1).max(1024),
    verified: z.literal(true),
  })
  .strict();

export async function manage(db: PoolClient, actor: string, action: string, input: unknown) {
  let id: string;
  switch (action) {
    case 'prices': {
      const p = price.parse(input);
      calculatePrice(p.rules);
      if (Date.parse(p.expiresAt) <= Math.max(Date.now(), Date.parse(p.effectiveAt)))
        throw new ValidationError('Check the rate validity dates.');
      id = (
        await db.query(
          `insert into communications.rates(version,organization_id,category,minimum_quantity,rules,verified,approved_by,effective_at,expires_at) values ($1,$2,$3,$4,$5,true,$6,$7,$8) returning id`,
          [p.version, p.organizationId, p.category, p.minimumQuantity, p.rules, actor, p.effectiveAt, p.expiresAt],
        )
      ).rows[0].id;
      break;
    }
    case 'templates': {
      const p = approved.parse(input);
      if (!env.WHATSAPP_BUSINESS_ID || !env.WHATSAPP_PHONE_ID)
        throw new ConflictError('Verify the sender before registering templates.');
      const slots = p.body.match(/{{\d+}}/g) ?? [];
      if (slots.length !== p.variables.length || slots.some((s, n) => s !== '{{' + (n + 1) + '}}'))
        throw new ValidationError('Use consecutive numbered body placeholders.');
      if (!!p.groupId === !!p.groupIds) throw new ValidationError('Choose one group or a list of groups.');
      const groups = p.groupIds ?? [p.groupId!];
      const eligible = new Set(
        (await groupReadiness(db, p.groupId ?? null)).filter((g) => g.eligible).map((g) => g.id),
      );
      if (new Set(groups).size !== groups.length || groups.some((group) => !eligible.has(group)))
        throw new ValidationError('Refresh the group list and select eligible groups only.');
      // One statement keeps the entire selection atomic on a version conflict.
      const { rows } = await db.query<{ id: string }>(
        `insert into communications.templates(group_id,provider_id,business_id,sender_id,name,language,version,category,purpose,variables,body,approved_by,verified_at)
 select group_id,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now() from unnest($1::uuid[]) as selected(group_id) returning id`,
        [
          groups,
          p.providerId,
          env.WHATSAPP_BUSINESS_ID,
          env.WHATSAPP_PHONE_ID,
          p.name,
          p.language,
          p.version,
          p.category,
          p.purpose,
          p.variables,
          p.body,
          actor,
        ],
      );
      for (const row of rows) await audit(db, actor, action, row.id);
      return { id: rows[0].id, count: rows.length };
    }
    case 'archive': {
      id = z.object({ id: uuid }).strict().parse(input).id;
      if (
        !(
          await db.query('update communications.templates set archived_at=now() where id=$1 and archived_at is null', [
            id,
          ])
        ).rowCount
      )
        throw new NotFoundError('Template');
      break;
    }
    case 'status': {
      const p = z
        .object({ id: uuid, status: z.enum(['frozen', 'suspended', 'active']), reason })
        .strict()
        .parse(input);
      id = p.id;
      if (
        !(
          await db.query(
            "update communications.wallets set status=$2,updated_at=now(),version=version+1 where id=$1 and status<>'closed'",
            [id, p.status],
          )
        ).rowCount
      )
        throw new NotFoundError('Wallet');
      break;
    }
    case 'adjustments': {
      const p = z.discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('promotion'),
            walletId: uuid,
            cents: z.number().int().positive().max(10000000),
            reason,
          })
          .strict(),
        z.object({ kind: z.literal('release'), intentId: uuid, reason }).strict(),
        ...(['reverse', 'refund'] as const).map((kind) =>
          z.object({ kind: z.literal(kind), entryId: z.string().regex(/^\d{1,18}$/), reason }).strict(),
        ),
      ]);
      const a = p.parse(input);
      const source =
        a.kind === 'promotion'
          ? { wallet_id: a.walletId, amount: a.cents }
          : a.kind === 'release'
            ? (
                await db.query(
                  `select wallet_id,amount from communications.ledger where kind='reserve' and intent_id=$1`,
                  [a.intentId],
                )
              ).rows[0]
            : (
                await db.query('select wallet_id,amount from communications.ledger where id=$1 and kind=$2', [
                  a.entryId,
                  a.kind === 'refund' ? 'credit' : 'charge',
                ])
              ).rows[0];
      if (!source) throw new NotFoundError('Original entry');
      id = (
        await db.query(
          `insert into communications.adjustments(wallet_id,requested_by,reason,cents,kind,entry_id,hold_id)
 values($1,$2,$3,$4,$5,$6,$7) returning id`,
          [
            source.wallet_id,
            actor,
            a.reason,
            source.amount,
            a.kind,
            'entryId' in a ? a.entryId : null,
            'intentId' in a ? a.intentId : null,
          ],
        )
      ).rows[0].id;
      break;
    }
    case 'approve': {
      id = z.object({ id: uuid }).strict().parse(input).id;
      const {
        rows: [a],
      } = await db.query(
        'update communications.adjustments set approved_by=$2 where id=$1 and approved_by is null and requested_by<>$2 returning *',
        [id, actor],
      );
      if (!a) throw new ConflictError('An open request and a different approver are required.');
      if (a.kind === 'release') {
        const found = await db.query(
          "select id from communications.intents where id=$1 and billing='review' for update",
          [a.hold_id],
        );
        if (!found.rowCount) throw new ConflictError('Only unresolved holds may be released after review.');
        await settle(db, a.hold_id, 'release', a.reason, actor);
      } else if (a.kind === 'promotion') {
        await db.query(
          `insert into communications.ledger(wallet_id,kind,amount,adjustment_id,actor,reason) values ($1,'promotion',$2,$3,$4,$5)`,
          [a.wallet_id, a.cents, id, actor, a.reason],
        );
      } else {
        await db.query(
          `insert into communications.ledger(wallet_id,kind,amount,tax,original,actor,reason) select wallet_id,$2,amount,tax,id,$3,$4 from communications.ledger where id=$1`,
          [a.entry_id, a.kind, actor, a.reason],
        );
        if (a.kind === 'refund')
          await db.query(
            `update communications.topups set state='reversed',updated_at=now() where id=(select topup_id from communications.ledger where id=$1)`,
            [a.entry_id],
          );
      }
      break;
    }
    default:
      throw new NotFoundError('Operation');
  }
  await audit(db, actor, action, id, action === 'status' ? input : {});
  return { id };
}
export async function analytics(db: PoolClient) {
  const query = async (sql: string) => (await db.query(sql)).rows;
  const [totals] = await query(`with amounts as(select
 coalesce(sum(case kind when 'credit' then amount when 'refund' then -amount end),0) funding,
 coalesce(sum(case kind when 'charge' then amount-tax when 'reverse' then tax-amount end),0)*10 revenue,
 coalesce(sum(cost_mills) filter(where kind='charge'),0) cost,
 coalesce(sum(case kind when 'charge' then tax when 'reverse' then -tax end),0) tax
 from communications.ledger where created_at>=${monthStart})
 select *,revenue-cost profit,round((revenue-cost)*100/nullif(revenue,0),2) margin,
 (select coalesce(sum(available+reserved),0) from communications.wallets) liability,
 (select coalesce(sum(reserved),0) from communications.wallets) held,
 (select count(*) from communications.inbox where group_id is null) inbound_unmatched,
 (select count(*) from communications.reconciliation where available_difference<>0 or reserved_difference<>0 or promotional_difference<>0) discrepancies from amounts`);
  const breakdown = await query(
    `select t.category,r.version,count(*) messages,count(*) filter(where i.billing='charged') charged,count(*) filter(where i.billing='released') released,count(*) filter(where i.dispatch='failed') failed,count(*) filter(where i.billing='review') review from communications.intents i join communications.quotes q on q.id=i.quote_id join communications.templates t on t.id=q.template_id join communications.rates r on r.id=q.rate_id where i.created_at>=${monthStart} group by t.category,r.version`,
  );
  const wallets = await query(
    `select id,status,available,reserved,promotional from communications.wallets order by updated_at desc limit 50`,
  );
  const prices = await query(
    'select id,version,market,category,minimum_quantity,effective_at,expires_at,rules from communications.rates order by effective_at desc limit 50',
  );
  const approvals = await query(
    'select * from communications.adjustments where approved_by is null order by created_at limit 50',
  );
  const exceptions =
    await query(`select id::text,'delivery' kind,created_at from communications.intents where billing='review'
 union all select t.id::text,'payment',t.created_at from communications.topups t where t.state='reconciliation_required'
 and not exists(select 1 from communications.mpesa_cases c where c.topup_id=t.id)
 union all select event_key,'event',received_at from communications.events where resolution in ('review','unmatched') order by created_at limit 100`);
  const unlinkedInbound = await query(
    'select kind,received_at from communications.inbox where group_id is null order by received_at desc limit 20',
  );
  const templates = await query(
    'select id,group_id,name,category,language,version,verified_at from communications.templates where archived_at is null order by verified_at desc limit 100',
  );
  const groups = await groupReadiness(db, null);
  return {
    totals,
    breakdown,
    wallets,
    prices,
    approvals,
    exceptions,
    unlinkedInbound,
    templates,
    groups,
    rollout: groupRollout(),
  };
}
