export type JobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export type JobType =
  | 'opportunity_feed_sync'
  | 'billing_document'
  | 'social_editorial'
  | 'sheets_sync'
  | 'slack_digest'
  | 'clickup_scan'
  | 'customer_health_refresh'
  | 'enterprise_wa_scan'
  | 'enterprise_wa_send'
  | 'platform_delivery'
  | 'enterprise_invoice_audit'
  | 'enterprise_reconcile'
  | 'enterprise_invoice'
  | 'enterprise_webhook_delivery'
  | 'enterprise_onboarding_sheet'
  | 'email_campaign_process' // Process due email schedules (every 5 min)
  | 'email_campaign_launch' // Ad-hoc: launch one email campaign (enqueued on demand)
  | 'email_retry_failed' // Legacy job retained to drain existing queue entries
  | 'email_send' // Ad-hoc: send one templated email (replaces lib/queue's Redis email fan-out)
  | 'email_campaign_drain' // Drain due email_campaign_recipients rows for in-flight campaigns (every 5 min)
  | 'newsletter_digest_drain' // Drain pending newsletter_digest_recipients rows for in-flight digests (every 5 min)
  | 'email_birthday' // Birthday emails (daily 07:00 UTC)
  | 'email_overdue_invoices' // Overdue invoice reminders (daily 09:00 UTC)
  | 'email_recurring_invoices' // Process recurring invoices (daily 06:00 UTC)
  | 'email_weekly_summary' // Member weekly summary (Monday 08:00 UTC)
  | 'email_member_statements' // Per-member account statements, all active groups (1st of month, 10:00 UTC)
  | 'mpesa_reconcile' // Reconcile stuck M-Pesa transactions (every 5 min)
  | 'mpesa_paybill_sweep' // Detect completed inbound C2B paybill transactions with no domain record (hourly)
  | 'mpesa_replay_callbacks' // DLQ replay of unprocessed inbound callbacks (every 5 min)
  | 'mpesa_reconcile_charges' // Backfill missing B2C charge rows + journals (daily 03:00 UTC)
  | 'mpesa_daily_report' // Daily M-Pesa reconciliation email to officers (daily 20:00 UTC / 23:00 EAT)
  | 'mpesa_balance_snapshot' // Trigger an Account Balance query for the sub-accounts (daily 05:00 UTC)
  | 'accounting_balance_drift' // Audit accounts.balance vs journal_lines sums (daily 04:00 UTC)
  | 'gl_cash_reconciliation' // Compare GL Cash total to the real Daraja M-Pesa balance (daily 05:30 UTC)
  | 'governance_compute_metrics' // Populate governance_snapshots/health_scores/alerts for every active group (1st of month, 11:00 UTC)
  | 'cleanup_expired_tokens' // Remove expired refresh tokens (daily 02:00 UTC)
  | 'notify_loan_due_alerts' // Loan repayment due/overdue alerts (daily 06:00 UTC)
  | 'notify_contribution_reminders' // Monthly contribution/welfare balance + arrears SMS for groups with a configured contribution-plan.service.ts plan (1st of month, 08:00 UTC)
  | 'notify_weekly_savings_update' // Weekly savings-update SMS to EVERY active member (total contributed, group total, outstanding vs weekly-contribution-default.service.ts's per-group/platform target) — unlike notify_contribution_reminders, not limited to groups with a configured plan (Monday 09:00 EAT)
  | 'sms_birthday_reminders' // Birthday SMS for opted-in groups (daily 07:00 UTC, alongside email_birthday)
  | 'hr_mail_drain'
  | 'enterprise_outreach_inbox_sync'
  | 'enterprise_outreach_delivery'
  | 'enterprise_outreach_mailbox_test'
  | 'outbox_dispatch' // Drain the transactional event_outbox (every 5 min)
  | 'payment_orphan_monitor' // Alert on completed payments stuck in allocation_status='received' (hourly)
  | 'disbursement_orphan_monitor' // Alert on B2C disbursements stuck 'dispatched' with no callback (hourly)
  | 'payment_requests_expire' // Transition open payment_requests past expires_at to 'expired' (hourly, rule A6)
  | 'sms_bulk_send' // Ad-hoc: bill + dispatch a bulk/campaign SMS send (enqueued on demand)
  | 'marketing_campaign_sms_send' // Ad-hoc: dispatch an approved marketing_campaigns SMS leg (Phase 9.2)
  | 'sms_retry_failed' // Legacy SMS retry job, retained for queued rows
  | 'sms_process_schedules' // Fire due sms_schedules + scheduled campaigns (every 5 min)
  | 'sms_poll_dlr' // Poll provider for delivery status of sent messages (every 5 min)
  | 'sms_trigger_fire' // Ad-hoc: dispatch a delayed/retried trigger-rule execution
  | 'sms_low_balance_alert' // Ad-hoc: warn officers that SMS credits ran out (in-app + email, never SMS)
  | 'sms_provider_health' // Sample the provider's recent failure rate, alert staff on an outage (hourly)
  | 'sms_release_stale_reservations' // Recover SMS credit reservations orphaned by a crash (every 5 min)
  | 'sms_credit_reconciliation' // Report SMS credit/ledger and campaign-counter drift (daily 02:00 EAT)
  | 'sms_message_retention' // Redact SMS bodies past the retention window (daily 02:00 EAT)
  | 'sms_allowance_monthly_reset' // Zero the bundled SMS allowance for every active-subscription group (1st of month, 01:00 UTC)
  | 'organization_sms_allowance_grant' // Grant each org's bundled SMS allowance on its plan's monthly anniversary (daily)
  | 'organization_report_export' // Ad-hoc: render + upload one organization report export (enqueued on demand or by a due schedule)
  | 'organization_report_schedules_process' // Fire due report_schedules rows (every 5 min, mirrors sms_process_schedules)
  | 'admin_alert_deliver' // Ad-hoc: deliver one administrator SMS/email (retries with backoff)
  | 'admin_alert_digest' // Send the aggregated admin activity digest (every 5 min, self-gated by window)
  | 'system_health_check' // Check DB/Redis/jobs/SMS/callbacks and alert admins on failures (every 5 min)
  | 'cleanup_old_jobs'; // Prune completed/failed job_queue + stale job_logs rows (1st of month, 08:00 UTC)

export interface Job {
  id: string;
  type: JobType;
  payload: Record<string, unknown>;
  status: JobStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  last_error: string | null;
  dedup_key: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface EnqueueOptions {
  /** Higher = processed first within the same 5-min tick. Default 0. */
  priority?: number;
  /** ISO date or Date object — allows scheduling future jobs. Default now. */
  run_at?: Date;
  /** Max retry attempts before the job is permanently failed. Default 5. */
  max_attempts?: number;
  /** Unique string that prevents duplicate jobs (partial index on non-terminal rows). */
  dedup_key?: string;
}

export interface ProcessResult {
  processed: number;
  succeeded: number;
  failed: number;
  retried: number;
}
