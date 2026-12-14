import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { ConflictError, ForbiddenError, NotFoundError } from '@/lib/utils/errors';

const uuid = z.string().uuid();
const proposal = z
  .object({
    topupId: uuid,
    outcome: z.enum(['duplicate', 'no_debit', 'external_refund']),
    evidenceId: uuid.refine(
      (id) => id !== '00000000-0000-0000-0000-000000000000',
      'Use the finance evidence record ID.',
    ),
    verified: z.literal(true),
  })
  .strict();
const decision = z
  .object({
    topupId: uuid,
    reviewId: uuid,
    decision: z.enum(['approve', 'more_evidence', 'wrong_outcome']),
    verified: z.literal(true),
  })
  .strict();

async function requireReviewer(db: PoolClient, actor: string) {
  const role = await db.query(
    "select 1 from members where id=$1 and platform_role='super_admin' and is_active for share",
    [actor],
  );
  if (!role.rowCount) throw new ForbiddenError();
}

export async function disputes(db: PoolClient, actor: string, input: unknown) {
  await requireReviewer(db, actor);
  const { view, after } = z
    .object({ view: z.enum(['open', 'closed']).default('open'), after: uuid.optional() })
    .strict()
    .parse(input);
  const { rows } = await db.query(
    `select t.id,t.cents,t.wallet_id,t.environment,c.kind,c.observed_at,
       t.actor=$1 as own_payment,r.id as review_id,r.outcome,r.evidence_id,r.requested_at,
       r.requested_by=$1 as own_review,r.decision,r.decided_at
     from communications.mpesa_cases c join communications.topups t on t.id=c.topup_id
     left join lateral (
       select * from communications.mpesa_reviews where topup_id=t.id
       order by requested_at desc,id desc limit 1
     ) r on true
     where t.state=$2 and ($3::uuid is null or (c.observed_at,c.topup_id) >
       (select observed_at,topup_id from communications.mpesa_cases where topup_id=$3))
     order by c.observed_at,c.topup_id limit 21`,
    [actor, view === 'open' ? 'reconciliation_required' : 'closed_uncredited', after],
  );
  return { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19].id : null };
}

export async function reviewDispute(
  db: PoolClient,
  actor: string,
  action: 'propose-dispute' | 'decide-dispute',
  input: unknown,
) {
  const p = action === 'propose-dispute' ? proposal.parse(input) : decision.parse(input);
  await requireReviewer(db, actor);
  const {
    rows: [attempt],
  } = await db.query(
    `select t.actor,t.state,c.kind from communications.topups t
     join communications.mpesa_cases c on c.topup_id=t.id where t.id=$1 for update of t`,
    [p.topupId],
  );
  if (!attempt) throw new NotFoundError('Disputed payment');
  if (attempt.actor === actor) throw new ForbiddenError('The payer cannot review this dispute.');
  if (attempt.state !== 'reconciliation_required') throw new ConflictError('This dispute is already closed.');
  if (attempt.kind === 'unbound' && (!('decision' in p) || p.decision === 'approve')) {
    const {
      rows: [{ succeeded }],
    } = await db.query('select communications.has_stk_success($1) as succeeded', [p.topupId]);
    if (succeeded || ('outcome' in p && p.outcome !== 'no_debit'))
      throw new ConflictError(
        'Missing checkout. Verify no debit with the provider and escalate any successful callback.',
      );
  }
  if ('outcome' in p) {
    const {
      rows: [created],
    } = await db.query(
      `insert into communications.mpesa_reviews(topup_id,outcome,evidence_id,requested_by)
       values($1,$2,$3,$4) on conflict do nothing returning id`,
      [p.topupId, p.outcome, p.evidenceId, actor],
    );
    if (!created) throw new ConflictError('Another proposal is already awaiting review.');
    return created;
  }
  const {
    rows: [result],
  } = await db.query(
    `update communications.mpesa_reviews set decision=$3,decided_by=$4
     where id=$1 and topup_id=$2 and requested_by<>$4 and decision is null returning id,decision`,
    [p.reviewId, p.topupId, p.decision, actor],
  );
  if (!result) throw new ConflictError('An open proposal and a different reviewer are required.');
  return result;
}
