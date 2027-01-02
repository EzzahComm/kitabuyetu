-- Read-only capacity/retention estimate. Execute only as an approved admin on the
-- explicitly selected database. Do not run continuously: candidate counts scan history.
-- The exact eligibility predicates mirror lib/jobs/db.ts, not a purge instruction.
-- Never use this output to authorize backup, deletion, reindex, VACUUM FULL or DDL.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '1s';
WITH reader AS (
  SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = current_user
                   AND (rolsuper OR rolbypassrls)) AS passed
),
references_to_history AS (
  SELECT c.conrelid::regclass::text AS source_table,
         c.confrelid::regclass::text AS target_table,
         c.conname AS constraint_name,
         c.confdeltype::text AS delete_action,
         pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
  WHERE c.contype = 'f' AND c.confrelid IN ('public.job_queue'::regclass, 'public.job_logs'::regclass)
),
queue_eligibility AS (
  SELECT count(*) AS candidates
  FROM public.job_queue j
  WHERE (SELECT passed FROM reader)
    AND j.status = 'completed'
    AND j.updated_at < NOW() - make_interval(days => 30)
    AND j.type IN ('mpesa_reconcile','sms_release_stale_reservations','sms_poll_dlr',
      'sms_process_schedules','mpesa_replay_callbacks','organization_report_schedules_process',
      'sms_retry_failed','email_retry_failed','system_health_check','admin_alert_digest',
      'outbox_dispatch','cleanup_old_jobs')
    AND NOT EXISTS (SELECT 1 FROM public.reminder_dispatch_log r WHERE r.job_execution_id=j.id)
    AND NOT EXISTS (SELECT 1 FROM public.organization_report_exports e WHERE e.job_id=j.id)
    AND NOT EXISTS (SELECT 1 FROM public.job_logs l WHERE l.job_id=j.id AND l.status NOT IN ('started','completed'))
),
log_eligibility AS (
  SELECT count(*) AS candidates
  FROM public.job_logs WHERE (SELECT passed FROM reader)
    AND status IN ('started','completed') AND created_at < NOW() - make_interval(days => 7)
),
recent_cleanup AS (
  SELECT count(*) FILTER (WHERE status='completed') AS completed,
         count(*) FILTER (WHERE status='failed') AS failed,
         max(updated_at) FILTER (WHERE status='completed') AS last_completed
  FROM public.job_queue WHERE (SELECT passed FROM reader)
    AND type='cleanup_old_jobs' AND updated_at >= NOW()-interval '7 days'
),
relation_sizes AS (
  SELECT n.nspname AS schema_name,c.relname AS relation_name,
    pg_total_relation_size(c.oid) AS total_bytes,
    pg_indexes_size(c.oid) AS index_bytes,
    s.n_live_tup AS live_rows_estimate,s.n_dead_tup AS dead_rows_estimate,
    s.last_autovacuum,s.last_vacuum
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_stat_user_tables s ON s.relid=c.oid
  WHERE c.relkind='r' AND ((n.nspname='public' AND c.relname IN
    ('job_queue','job_logs','sms_usage_logs','email_logs','whatsapp_messages','notifications','audit_logs'))
    OR (n.nspname='net' AND c.relname='_http_response'))
)
SELECT current_database() AS database_name,
  current_setting('server_version') AS postgres_version,
  NOW() AS checked_at,
  pg_database_size(current_database()) AS database_bytes,
  reader.passed AS unfiltered_reader,
  CASE WHEN reader.passed THEN q.candidates END AS queue_candidates,
  CASE WHEN reader.passed THEN l.candidates END AS log_candidates,
  CASE WHEN reader.passed THEN c.completed END AS cleanup_completed_last_7d,
  CASE WHEN reader.passed THEN c.failed END AS cleanup_failed_last_7d,
  CASE WHEN reader.passed THEN c.last_completed END AS latest_cleanup_completed,
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.target_table,r.source_table,r.constraint_name)
     FROM references_to_history r) AS inbound_fk_inventory,
  (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.total_bytes DESC)
     FROM relation_sizes s) AS capacity_inventory
FROM reader CROSS JOIN queue_eligibility q CROSS JOIN log_eligibility l CROSS JOIN recent_cleanup c;
COMMIT;
