import type { PoolClient } from 'pg';
import { PLATFORM_PAYMENTS_CTE } from './platform-revenue-classification';

export interface Snapshot {
  as_of: string;
  groups: string;
  organizations: string | null;
  subscriptions: string;
  invoices: string;
  topups: string;
  enterprise: string | null;
  fees: string;
  sms_cost: string;
  unpriced: string;
  wa_net: string | null;
  wa_cost: string | null;
}

// Older installations may not yet have Enterprise receipts or the opt-in wallet.
export function snapshotSql(enterprise: boolean, wallet: boolean) {
  return `WITH ${PLATFORM_PAYMENTS_CTE},
period AS (SELECT date_trunc('month',now() AT TIME ZONE 'Africa/Nairobi') AT TIME ZONE 'Africa/Nairobi' AS start_at),
receipts AS (
 SELECT coalesce(sum(pp.amount) filter(where stream='subscription'),0) subscriptions,
 coalesce(sum(pp.amount) filter(where stream='invoice'),0) invoices,
 coalesce(sum(pp.amount) filter(where stream='sms_topup'),0) topups
 FROM platform_payments pp JOIN public.payments p ON p.id=pp.id CROSS JOIN period
 WHERE p.currency='KES' AND coalesce(p.payment_date,p.created_at) BETWEEN start_at AND now()
), usage_by_day AS (
 SELECT provider, (coalesce(settled_at,sent_at,created_at) AT TIME ZONE 'Africa/Nairobi')::date AS day,
 sum(greatest(segments,1)) units
 FROM public.sms_usage_logs CROSS JOIN period
 WHERE channel='sms' AND billing_state='consumed' AND coalesce(settled_at,sent_at,created_at) BETWEEN start_at AND now()
 GROUP BY 1,2
), sms AS (
 SELECT coalesce(sum(u.units*c.unit_cost),0) sms_cost,coalesce(sum(u.units) filter(where c.unit_cost is null),0) unpriced
 FROM usage_by_day u LEFT JOIN LATERAL (
 SELECT unit_cost FROM public.sms_provider_costs pc WHERE pc.provider=u.provider AND pc.currency='KES'
 AND pc.effective_from<=u.day AND (pc.effective_to IS NULL OR pc.effective_to>=u.day)
 ORDER BY effective_from DESC LIMIT 1) c ON true
)
SELECT now() as as_of, receipts.*,sms.*,
 (SELECT coalesce(sum(s.monthly_fee),0) FROM public.subscriptions s JOIN public.payments p ON p.id=s.payment_id
 WHERE p.status='completed' AND p.currency='KES' AND p.amount>0 AND s.status='active' AND s.monthly_fee>0
 AND s.started_at<=now() AND s.expires_at>now()) AS groups,
 (SELECT coalesce(sum(platform_fee_amount),0) FROM public.campaign_withdrawals CROSS JOIN period
 WHERE status='completed' AND completed_at BETWEEN start_at AND now()) AS fees,
 ${
   enterprise
     ? `(SELECT coalesce(sum(s.monthly_fee),0) FROM public.organization_subscriptions s
 JOIN public.organizations o ON o.id=s.organization_id JOIN public.enterprise_coverage c ON c.organization_id=o.id
 WHERE s.status='active' AND o.is_active AND c.paid_until>now() AND s.monthly_fee>0) AS organizations,
 (SELECT coalesce(sum(amount),0) FROM public.enterprise_mpesa_receipts CROSS JOIN period WHERE received_at BETWEEN start_at AND now()) AS enterprise`
     : 'NULL AS organizations,NULL AS enterprise'
 },
 wa.*
 FROM receipts CROSS JOIN sms CROSS JOIN (${
   wallet
     ? `SELECT
 coalesce(sum(case when credit='revenue' then mills when debit='revenue' then -mills end),0)/1000 AS wa_net,
 coalesce(sum(mills) filter(where debit='delivery_expense'),0)/1000 AS wa_cost
 FROM communications.postings CROSS JOIN period WHERE created_at BETWEEN start_at AND now()`
     : 'SELECT NULL AS wa_net,NULL AS wa_cost'
 }) wa`;
}

export async function commercialSnapshot(db: PoolClient) {
  const {
    rows: [available],
  } = await db.query(
    `SELECT to_regclass('public.enterprise_coverage') IS NOT NULL AND to_regclass('public.enterprise_mpesa_receipts') IS NOT NULL AS enterprise,to_regclass('communications.postings') IS NOT NULL AS wallet`,
  );
  return (await db.query<Snapshot>(snapshotSql(available.enterprise, available.wallet))).rows[0];
}
