import { isWhatsAppConfigured } from '@/lib/integrations/whatsapp-client';
import { withAdminDb } from '@/lib/db';

type Snapshot = {
  as_of: string;
  customers: number;
  ready: number;
  risk: number;
  missing: number;
  stale: number;
  trials: number;
  receipts: string;
  settled: number;
  overdue: number;
  review: number;
  wa: Record<string, number>;
  social: Record<string, number>;
  jobs: Record<string, number>;
  deliveries: { destination: string; pending: number; last: string | null }[];
  sheets: { book: string; last: string | null }[];
  unresolved: number;
  stuck: number;
};
const enabled = (key: string) => process.env[key] === 'true';

// One statement keeps related counts on the same Postgres snapshot. Never return job payloads or errors.
export async function operations(userId: string, role: string, days: number) {
  const result = await withAdminDb((db) =>
    db.query<Snapshot>(
      `
 WITH cohort AS (
 SELECT o.id,h.progress,h.band,h.checked_at,c.trial_ends_at,c.paid_until
 FROM organizations o JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active'
 LEFT JOIN enterprise_customer_health h ON h.organization_id=o.id
 LEFT JOIN enterprise_coverage c ON c.organization_id=o.id WHERE o.is_active
 ), cutoff AS (SELECT now()-$3::integer*interval '24 hours' AS since),
 health AS (
 SELECT count(*)::int customers,count(*) FILTER(WHERE progress=100)::int ready,
 count(*) FILTER(WHERE band IN ('At risk','Critical'))::int risk,
 count(*) FILTER(WHERE checked_at IS NULL)::int missing,
 count(*) FILTER(WHERE checked_at<now()-interval '36 hours')::int stale,
 count(*) FILTER(WHERE trial_ends_at>now() AND (paid_until IS NULL OR paid_until<=now()))::int trials FROM cohort
 ), billing AS (
 SELECT count(*) FILTER(WHERE settled_at>=(SELECT since FROM cutoff))::int settled,
 count(*) FILTER(WHERE review_required)::int review,
 count(*) FILTER(WHERE settled_at IS NULL AND due_at<now() AND NOT review_required)::int overdue
 FROM enterprise_invoices
 )
 SELECT now()::text as_of,health.*,billing.*,
 (SELECT coalesce(sum(amount),0)::text FROM enterprise_mpesa_receipts WHERE received_at>=since) receipts,
 (SELECT coalesce(jsonb_object_agg(status,n),'{}') FROM
 (SELECT status,count(*) n FROM enterprise_wa_messages WHERE created_at>=since GROUP BY status) w) wa,
 (SELECT coalesce(jsonb_object_agg(state,n),'{}') FROM
 (SELECT state,count(*) n FROM social_drafts WHERE state IN ('review','approved','sending') OR reviewed_at>=since GROUP BY state) s) social,
 (SELECT count(*)::int FROM social_drafts WHERE state='sending' AND attempted_at<now()-interval '10 minutes') stuck,
 (SELECT coalesce(jsonb_object_agg(type,n),'{}') FROM
 (SELECT type,count(*) n FROM job_queue WHERE status='failed' AND updated_at>=greatest(since, now()-interval '30 days')
 AND type IN ('social_editorial','sheets_sync','slack_digest','clickup_scan','customer_health_refresh','enterprise_wa_scan','enterprise_wa_send','platform_delivery','enterprise_invoice_audit','enterprise_reconcile','enterprise_invoice','enterprise_webhook_delivery') GROUP BY type) j) jobs,
 (SELECT jsonb_agg(d) FROM (SELECT x.destination,count(p.id) FILTER(WHERE p.delivered_at IS NULL)::int pending,
 max(p.delivered_at) AS last FROM (VALUES ('clickup'),('slack')) x(destination)
 LEFT JOIN platform_integration_deliveries p ON p.destination=x.destination GROUP BY x.destination ORDER BY x.destination) d) deliveries,
 (SELECT jsonb_agg(b) FROM (SELECT x.book,max(q.updated_at) AS last FROM (VALUES ('success'),('finance'),('marketing')) x(book)
 LEFT JOIN job_queue q ON q.type='sheets_sync' AND q.status='completed' AND q.payload->>'book'=x.book
 AND EXISTS(SELECT FROM job_logs l WHERE l.job_id=q.id AND l.status='completed' AND l.message='Sheets '||x.book||' refreshed')
 GROUP BY x.book ORDER BY x.book) b) sheets,
 ((SELECT count(*) FROM platform_clickup_tasks WHERE task_id IS NULL AND reserved_at<now()-interval '10 minutes')+
 (SELECT count(*) FROM platform_slack_receipts WHERE slack_ts IS NULL AND reserved_at<now()-interval '10 minutes'))::int unresolved
 FROM health,billing,cutoff WHERE EXISTS(SELECT FROM members WHERE id=$1 AND is_active AND platform_role=$2 AND platform_role IN ('super_admin','ceo'))`,
      [userId, role, days],
    ),
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...row,
    days,
    flags: {
      clickup: enabled('PLATFORM_CLICKUP_ENABLED'),
      slack: enabled('PLATFORM_SLACK_ENABLED'),
      sheets: enabled('PLATFORM_SHEETS_ENABLED'),
      health: enabled('CUSTOMER_HEALTH_ENABLED'),
      whatsapp:
        enabled('WHATSAPP_LIFECYCLE_ENABLED') &&
        enabled('WHATSAPP_LIFECYCLE_SENDS') &&
        isWhatsAppConfigured() &&
        enabled('WHATSAPP_TEMPLATE_SENDS_ENABLED'),
      social: enabled('KY_SOCIAL_ENABLED'),
      handoff: enabled('KY_SOCIAL_ENABLED') && enabled('KY_SOCIAL_HANDOFF_ENABLED'),
    },
  };
}
export type Operations = NonNullable<Awaited<ReturnType<typeof operations>>>;
