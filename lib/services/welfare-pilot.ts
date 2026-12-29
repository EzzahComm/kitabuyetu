import type { PoolClient } from 'pg';
import type { CollectionHealth } from '@/lib/welfare/setup';

export function collectionMode(
  group: string,
  environment = process.env.MPESA_ENV,
  groups = process.env.WELFARE_COLLECTION_GROUPS,
) {
  if (!group || !groups?.split(',').some((id) => id.trim() === group)) return 'off';
  return environment === 'production' ? 'production' : environment === 'sandbox' ? 'sandbox' : 'off';
}

import type { PaymentAttempt, PaymentFilter } from '@/lib/welfare/payments';

const conditions = {
  stale: "t.status='pending' and t.initiated_at < now()-interval '15 minutes'",
  failed: "t.status='failed' and t.initiated_at >= now()-interval '24 hours'",
  unmatched: `t.status='completed' and not exists (
 select 1 from payments p join welfare_pool_contributions c on c.payment_id=p.id and c.group_id=p.group_id
 where p.group_id=t.group_id and p.mpesa_checkout_request_id=t.checkout_request_id and p.status='completed'
 and p.amount=t.amount and c.amount=p.amount and c.member_id=t.initiated_by
 and c.mpesa_receipt_number=p.mpesa_receipt_number
 )`,
};

export async function collectionHealth(db: PoolClient, group: string) {
  const result = await db.query<CollectionHealth>(
    `
 SELECT
 (count(*) filter(where ${conditions.stale}))::int stale,
 (count(*) filter(where ${conditions.failed}))::int failed,
 (count(*) filter(where ${conditions.unmatched}))::int unmatched
 FROM mpesa_stk_requests t WHERE t.group_id=$1 AND t.purpose='welfare'`,
    [group],
  );
  return result.rows[0];
}

export async function paymentAttempts(
  db: PoolClient,
  ctx: { groupId: string; userId: string },
  filter: PaymentFilter,
  page: number,
) {
  const mine = filter === 'mine';
  const size = 10;
  const result = await db.query<PaymentAttempt>(
    `
 SELECT t.id,t.checkout_request_id as reference,t.amount,t.initiated_at as started,
 coalesce(s.name,'General welfare') as scheme,
 case when ${conditions.stale} then 'stale'
 when ${conditions.unmatched} then 'unmatched'
 when t.status='completed' then 'credited'
 else t.status::text end as state
 FROM mpesa_stk_requests t
 LEFT JOIN welfare_schemes s ON s.id=t.welfare_scheme_id AND s.group_id=t.group_id
 WHERE t.group_id=$1 AND t.purpose='welfare' AND (${mine ? 't.initiated_by=$3' : conditions[filter]})
 ORDER BY t.initiated_at DESC,t.id DESC LIMIT 11 OFFSET $2`,
    [ctx.groupId, (page - 1) * size, ...(mine ? [ctx.userId] : [])],
  );
  return { items: result.rows.slice(0, size), more: result.rows.length > size };
}
