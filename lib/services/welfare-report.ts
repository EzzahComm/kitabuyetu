import { withDb, type TenantContext } from '@/lib/db';
import { fundSql } from './welfare.service';
import type { FundReport } from '@/lib/welfare/report';

// Keep totals, activity and decisions on the same PostgreSQL snapshot.
export function welfareReport(ctx: TenantContext, scheme: string) {
  return withDb(ctx, async (db) => {
    const { rows } = await db.query<FundReport>(
      `
 WITH fund AS (${fundSql}),
 months AS (
 SELECT date_trunc('month',now() at time zone 'Africa/Nairobi')-i*interval '1 month' AS start
 FROM generate_series(0,6) i
 ), activity AS (
 SELECT to_char(start,'YYYY-MM') AS month,
 coalesce((select sum(amount) from welfare_pool_contributions
 where group_id=$1 and coalesce(scheme_id::text,'general')=$2
 and created_at>=start at time zone 'Africa/Nairobi'
 and created_at<(start+interval '1 month') at time zone 'Africa/Nairobi'),0) as receipts,
 coalesce((select sum(amount_disbursed) from welfare_requests
 where group_id=$1 and coalesce(scheme_id::text,'general')=$2
 and disbursed_at>=start at time zone 'Africa/Nairobi'
 and disbursed_at<(start+interval '1 month') at time zone 'Africa/Nairobi'),0) as payouts
 FROM months
 ), votes AS (
 SELECT group_id,request_id,officer_id,decision,decided_at FROM welfare_decisions WHERE group_id=$1
 UNION ALL
 SELECT r.group_id,r.id,coalesce(r.rejected_by,r.approved_by),
 case when rejected_at is not null then 'reject' else 'approve' end,coalesce(rejected_at,approved_at)
 FROM welfare_requests r WHERE group_id=$1 and coalesce(rejected_at,approved_at) is not null
 AND NOT EXISTS(select 1 from welfare_decisions d where d.group_id=r.group_id and d.request_id=r.id)
 ), committee AS (
 SELECT count(*) filter(where d.decision='approve')::int approvals,
 count(*) filter(where d.decision='reject')::int rejections,
 count(distinct d.officer_id)::int reviewers,
 count(distinct d.request_id)::int reviewed,
 round(avg(extract(epoch from (d.decided_at-r.created_at))/3600),1) hours
 FROM votes d JOIN welfare_requests r ON r.group_id=d.group_id and r.id=d.request_id
 WHERE d.group_id=$1 AND coalesce(r.scheme_id::text,'general')=$2
 AND d.decided_at>=(select min(start) from months) at time zone 'Africa/Nairobi'
 )
 SELECT now() as generated, fund.collected,fund.paid,fund.balance,fund.reserved,fund.available,
 fund.pending_count::int as pending,
 (select json_agg(activity order by month) from activity) as months,
 (select row_to_json(committee) from committee) as committee
 FROM fund`,
      [ctx.groupId, scheme],
    );
    return rows[0];
  });
}
