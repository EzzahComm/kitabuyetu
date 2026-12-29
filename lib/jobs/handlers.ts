import { scanDuePages } from './lifecycle-scan';
import { shouldPauseScheduledSmsJob, shouldPauseScheduledBulkSms } from '@/lib/services/sms-dispatch-policy';
/**
 * Job handlers — one function per JobType.
 * Each handler must be:
 *   - Idempotent: safe to run more than once for the same logical event
 *   - Isolated: failures don't affect other jobs
 *   - Fast: Vercel Hobby functions time out at 10 s; keep handlers under 8 s
 */
import { emitSmsBulkActivity } from '@/lib/notifications';
import { classifyHealthTriage, recordHealthTriage } from '@/lib/notifications/health-triage';
import { logger } from '@/lib/logger';
import type { Job } from './types';
import { pool } from '@/lib/db';
import { normalizePhone } from '@/lib/utils/phone';
import type { ContributionStatementRow } from '@/lib/sms/contribution-statement';
import type { WeeklySavingsUpdateRow } from '@/lib/sms/weekly-savings-update';
import { tickBudgetExhausted } from './deadline';
import { toIsoWeekKey } from './week';

export interface HandlerResult {
  message: string;
  deferSeconds?: number;
  [key: string]: unknown;
}

/**
 * Route a job to its handler.
 * Throws on failure — the processor catches and handles retry/backoff.
 */
export async function handleJob(job: Job): Promise<HandlerResult> {
  if (await shouldPauseScheduledSmsJob(job)) {
    return { message: 'Scheduled SMS dispatch is paused' };
  }
  if (job.type === 'sms_bulk_send' && (await shouldPauseScheduledBulkSms(job.payload))) {
    return { message: 'Scheduled bulk SMS deferred during dispatch pause', deferSeconds: 3600 };
  }
  switch (job.type) {
    case 'billing_document': {
      const { kind, id, recipient } = job.payload;
      if (typeof id !== 'string') throw new Error('Missing billing document reference');
      const copyId = job.payload.copy === true ? job.id : undefined;
      let result;
      if (kind === 'quotation') {
        const { sendQuotationEmail } = await import('@/lib/services/quotation.service');
        result = await sendQuotationEmail(id, copyId);
      } else if (kind === 'enterprise_invoice' && copyId) {
        const { sendEnterpriseInvoiceCopy } = await import('@/lib/services/enterprise-billing.service');
        result = await sendEnterpriseInvoiceCopy(id, copyId);
      } else if (kind === 'enterprise_receipt') {
        const { sendEnterpriseReceipt } = await import('@/lib/services/enterprise-billing.service');
        result = await sendEnterpriseReceipt(id, copyId);
      } else {
        const { sendInvoiceEmail, sendReceiptEmail } = await import('@/lib/services/billing-email.service');
        if (kind === 'receipt') result = await sendReceiptEmail(id, copyId);
        else if (kind === 'invoice')
          result = await sendInvoiceEmail(id, recipient as { email: string; name: string } | undefined, copyId);
        else throw new Error('Unknown billing document type');
      }
      if (!result.success) throw new Error(result.error || 'Billing email failed');
      return { message: result.dryRun ? 'Billing email dry run' : 'Billing email accepted', provider: result.provider };
    }
    case 'social_editorial':
      return (await import('@/lib/services/social-editorial')).runEditorial(job.payload);
    case 'sheets_sync':
      return (await import('@/lib/services/platform-sheets')).syncWorkbook(job.payload);
    case 'slack_digest':
      return (await import('@/lib/services/platform-slack')).sendSlackDigest(job.payload);
    case 'clickup_scan':
      return (await import('@/lib/services/platform-clickup')).scanClickUp();
    case 'customer_health_refresh': {
      const { refreshCustomerHealth } = await import('@/lib/services/customer-health');
      return scanDuePages(refreshCustomerHealth, 20);
    }
    case 'enterprise_wa_scan':
    case 'enterprise_wa_send': {
      const { scanLifecycle, sendLifecycle } = await import('@/lib/services/enterprise-whatsapp');
      return job.type === 'enterprise_wa_scan' ? scanDuePages(scanLifecycle, 25) : sendLifecycle(job.payload);
    }
    case 'platform_delivery': {
      const { deliverPlatformEvent } = await import('@/lib/services/platform-delivery');
      return deliverPlatformEvent(job.payload);
    }
    case 'enterprise_invoice_audit': {
      const { auditEnterpriseInvoices } = await import('@/lib/services/enterprise-reconciliation');
      return auditEnterpriseInvoices();
    }
    case 'enterprise_reconcile': {
      const { checkEnterprisePrompt } = await import('@/lib/services/enterprise-reconciliation');
      return checkEnterprisePrompt();
    }
    case 'enterprise_invoice': {
      const { sendEnterpriseInvoice } = await import('@/lib/services/enterprise-billing.service');
      return sendEnterpriseInvoice();
    }
    case 'enterprise_webhook_delivery': {
      const { deliverEnterpriseWebhook } = await import('@/lib/enterprise-integration/webhooks');
      return deliverEnterpriseWebhook(job.payload);
    }
    case 'enterprise_onboarding_sheet': {
      const { syncOnboardingMembership } = await import('@/lib/enterprise-integration/onboarding-sheet');
      return syncOnboardingMembership(job.payload);
    }

    case 'email_campaign_process':
      return handleEmailCampaignProcess();

    case 'email_campaign_launch':
      return handleEmailCampaignLaunch(job.payload);

    case 'email_retry_failed':
      // Legacy queued jobs only have log metadata, without the original email payload.
      return { message: 'Skipped legacy email log retry' };

    case 'email_send':
      return handleEmailSend(job.payload);

    case 'email_campaign_drain':
      return handleEmailCampaignDrain();

    case 'newsletter_digest_drain':
      return handleNewsletterDigestDrain();

    case 'email_birthday':
      return handleEmailBirthday();

    case 'email_overdue_invoices':
      return handleEmailOverdueInvoices();

    case 'email_recurring_invoices':
      return handleEmailRecurringInvoices();

    case 'email_weekly_summary':
      return handleEmailWeeklySummary();

    case 'email_member_statements':
      return handleEmailMemberStatements();

    case 'mpesa_reconcile':
      return handleMpesaReconcile();

    case 'mpesa_paybill_sweep':
      return handleMpesaPaybillSweep();

    case 'mpesa_replay_callbacks':
      return handleMpesaReplayCallbacks();

    case 'mpesa_reconcile_charges':
      return handleMpesaReconcileCharges();

    case 'mpesa_daily_report':
      return handleMpesaDailyReport();

    case 'mpesa_balance_snapshot':
      return handleMpesaBalanceSnapshot();

    case 'opportunity_feed_sync': {
      const { syncOpportunityFeed } = await import('@/lib/services/opportunity-feed');
      return { message: 'Opportunity feed sync completed', ...(await syncOpportunityFeed()) };
    }

    case 'hr_mail_drain': {
      const { drainHrMail } = await import('@/lib/services/hr-mail');
      return { message: 'HR mail tick completed', ...(await drainHrMail()) };
    }

    case 'enterprise_outreach_inbox_sync': {
      const { syncEnterpriseOutreachInbox } = await import('@/lib/services/enterprise-outreach-inbox.service');
      const result = await syncEnterpriseOutreachInbox();
      return { message: 'Enterprise outreach inbox sync completed', ...result };
    }

    case 'enterprise_outreach_delivery': {
      const { drainApprovedEnterpriseOutreach } = await import('@/lib/services/enterprise-outreach-delivery.service');
      return { message: 'Enterprise outreach delivery tick completed', ...(await drainApprovedEnterpriseOutreach()) };
    }

    case 'enterprise_outreach_mailbox_test': {
      if (job.max_attempts !== 1) throw new Error('Mailbox verification must be a one-attempt job');
      const { verifyEnterpriseMailbox } = await import('@/lib/services/enterprise-outreach-delivery.service');
      return { message: 'Enterprise SMTP accepted the internal test', ...(await verifyEnterpriseMailbox(job.id)) };
    }

    case 'outbox_dispatch':
      return handleOutboxDispatch();

    case 'payment_orphan_monitor':
      return handlePaymentOrphanMonitor();

    case 'disbursement_orphan_monitor':
      return handleDisbursementOrphanMonitor();

    case 'payment_requests_expire':
      return handlePaymentRequestsExpire();

    case 'accounting_balance_drift':
      return handleAccountingBalanceDrift();

    case 'gl_cash_reconciliation':
      return handleGLCashReconciliation();

    case 'governance_compute_metrics':
      return handleGovernanceComputeMetrics(job.payload);

    case 'cleanup_expired_tokens':
      return handleCleanupExpiredTokens();

    case 'notify_loan_due_alerts':
      return handleLoanDueAlerts(job);

    case 'notify_contribution_reminders':
      await import('@/lib/services/welfare-reminders')
        .then((m) => m.remindWelfare(job.id))
        .catch(() => logger.warn('[welfare] Reminder scan unavailable'));
      return handleContributionReminders(job);

    case 'notify_weekly_savings_update':
      return handleWeeklySavingsUpdate(job);

    case 'sms_birthday_reminders':
      return handleSmsBirthdayReminders(job);

    case 'sms_bulk_send':
      return handleSmsBulkSend(job.payload, job.id);

    case 'marketing_campaign_sms_send':
      return handleMarketingCampaignSmsSend(job.payload, job.id);

    case 'sms_retry_failed':
      return { message: 'Legacy SMS retry skipped: failed messages are terminal' };

    case 'sms_process_schedules':
      return handleSmsProcessSchedules();

    case 'sms_poll_dlr':
      return handleSmsPollDlr();

    case 'sms_trigger_fire':
      return handleSmsTriggerFire(job.payload);

    case 'admin_alert_deliver':
      return handleAdminAlertDeliver(job.payload);

    case 'admin_alert_digest':
      return handleAdminAlertDigest();

    case 'system_health_check':
      return handleSystemHealthCheck(job);

    case 'sms_low_balance_alert':
      return handleSmsLowBalanceAlert(job.payload);

    case 'sms_provider_health':
      return handleSmsProviderHealth();

    case 'sms_release_stale_reservations':
      return handleSmsReleaseStaleReservations();

    case 'sms_credit_reconciliation':
      return handleSmsCreditReconciliation();

    case 'sms_message_retention':
      return handleSmsMessageRetention();

    case 'sms_allowance_monthly_reset':
      return handleSmsAllowanceMonthlyReset();

    case 'organization_sms_allowance_grant':
      return handleOrganizationSmsAllowanceGrant();

    case 'organization_report_export':
      return handleOrganizationReportExport(job);

    case 'organization_report_schedules_process':
      return handleOrganizationReportSchedulesProcess();

    case 'cleanup_old_jobs':
      return handleCleanupOldJobs();

    default: {
      const exhaustiveCheck: never = job.type;
      throw new Error(`Unknown job type: ${exhaustiveCheck}`);
    }
  }
}

// ── Email handlers ────────────────────────────────────────────

async function handleEmailCampaignProcess(): Promise<HandlerResult> {
  const { processDueSchedules } = await import('@/lib/services/scheduler.service');
  const result = await processDueSchedules();
  return { message: 'Email campaigns processed', ...flattenResult(result) };
}

/**
 * OPTIMIZATION_CLEANUP_AUDIT.md High #6 — launchCampaign's per-recipient
 * insert+enqueue loop previously ran directly inside the launch HTTP
 * request (uncapped, one round trip per recipient). Routes now enqueue
 * this job instead and return immediately; the loop runs here, off the
 * request path, with the job queue's own retry/backoff.
 */
async function handleEmailCampaignLaunch(payload: Record<string, unknown>): Promise<HandlerResult> {
  const campaignId = payload.campaignId ? String(payload.campaignId) : '';
  if (!campaignId) return { message: 'Email campaign launch skipped: no campaignId' };

  const { launchCampaign } = await import('@/lib/services/campaign.service');
  await launchCampaign(campaignId);
  return { message: 'Email campaign launched', campaignId };
}

/**
 * Send one templated email. Replaces lib/queue's Redis fan-out — every
 * `queueEmail()` call now enqueues this job type instead of a Redis item.
 * Throwing on failure lets the processor's existing retry/backoff handle
 * it, the same guarantee the old queue's requeueWithBackoff/DLQ gave.
 */
async function handleEmailSend(payload: Record<string, unknown>): Promise<HandlerResult> {
  const { sendTemplatedEmail } = await import('@/lib/services/email.service');
  const to = Array.isArray(payload.to) ? payload.to.map(String) : String(payload.to ?? '');
  const templateKey = String(payload.templateKey ?? '');

  const attachments = payload.attachments as
    { filename: string; content: string | { type: 'Buffer'; data: number[] }; contentType: string }[] | undefined;

  const result = await sendTemplatedEmail({
    templateKey,
    to,
    locale: typeof payload.locale === 'string' ? payload.locale : undefined,
    from: typeof payload.from === 'string' ? payload.from : undefined,
    replyTo: typeof payload.replyTo === 'string' ? payload.replyTo : undefined,
    attachments: attachments?.map((attachment) => ({
      ...attachment,
      content: typeof attachment.content === 'string' ? attachment.content : Buffer.from(attachment.content.data),
    })),
    vars: (payload.vars ?? {}) as Record<string, string | number | boolean | null | undefined>,
    groupId: payload.groupId ? String(payload.groupId) : null,
    userId: payload.userId ? String(payload.userId) : undefined,
    referenceId: payload.referenceId ? String(payload.referenceId) : undefined,
    referenceType: payload.referenceType ? String(payload.referenceType) : undefined,
  });

  if (!result.success) throw new Error(result.error ?? `Email send failed (${templateKey})`);
  return { message: `Email sent (${templateKey})`, provider: result.provider };
}

/**
 * Drain a batch of due email_campaign_recipients rows for in-flight
 * campaigns — the replacement for email_queue_drain's Redis-based
 * per-recipient fan-out (OPTIMIZATION_CLEANUP_AUDIT.md's lib/queue +
 * lib/jobs merge). See drainCampaignRecipients() for the claim query.
 */
async function handleEmailCampaignDrain(): Promise<HandlerResult> {
  const { drainCampaignRecipients } = await import('@/lib/services/campaign.service');
  const result = await drainCampaignRecipients();
  return {
    message: `Email campaign drain (${result.sent} sent, ${result.failed} failed of ${result.processed})`,
    ...result,
  };
}

/**
 * Drain a batch of pending newsletter_digest_recipients rows for in-flight
 * digests — mirrors handleEmailCampaignDrain, but for the platform-level
 * newsletter audience (lib/services/newsletter-digest.service.ts) instead of
 * a group's own members.
 */
async function handleNewsletterDigestDrain(): Promise<HandlerResult> {
  const { drainDigestRecipients } = await import('@/lib/services/newsletter-digest.service');
  const result = await drainDigestRecipients();
  return {
    message: `Newsletter digest drain (${result.sent} sent, ${result.failed} failed of ${result.processed})`,
    ...result,
  };
}

async function handleEmailBirthday(): Promise<HandlerResult> {
  const { sendBirthdayEmails } = await import('@/lib/services/member-email.service');
  await sendBirthdayEmails();
  return { message: 'Birthday emails sent' };
}

async function handleEmailOverdueInvoices(): Promise<HandlerResult> {
  const { sendOverdueInvoiceReminders } = await import('@/lib/services/billing-email.service');
  await sendOverdueInvoiceReminders();
  return { message: 'Overdue invoice reminders sent' };
}

async function handleEmailRecurringInvoices(): Promise<HandlerResult> {
  const { processRecurringInvoices } = await import('@/lib/services/billing-email.service');
  await processRecurringInvoices();
  return { message: 'Recurring invoices processed' };
}

async function handleEmailWeeklySummary(): Promise<HandlerResult> {
  const { sendWeeklySummaries } = await import('@/lib/services/report-email.service');
  await sendWeeklySummaries();
  return { message: 'Weekly summaries sent' };
}

async function handleEmailMemberStatements(): Promise<HandlerResult> {
  const { sendAllGroupMemberStatements } = await import('@/lib/services/statement-email.service');
  const result = await sendAllGroupMemberStatements();
  return {
    message: `Member statements sent (${result.sent} sent, ${result.skipped} skipped, ${result.groups} groups)`,
    ...result,
  };
}

// ── M-Pesa handler ────────────────────────────────────────────

async function handleMpesaReconcile(): Promise<HandlerResult> {
  // Idempotency: runReconciliation checks transaction IDs before acting.
  // Pass null/null for a global (cross-group) reconciliation pass.
  const { runReconciliation } = await import('@/lib/services/mpesa.service');
  const result = await runReconciliation(null, null);
  return { message: 'M-Pesa reconciliation complete', ...flattenResult(result) };
}

async function handleMpesaReplayCallbacks(): Promise<HandlerResult> {
  const { replayUnprocessedCallbacks } = await import('@/lib/services/mpesa.service');
  const { replayGroupPaymentResults } = await import('@/lib/services/group-payment-results.service');
  const { sweepWhatsAppPayments } = await import('@/lib/services/whatsapp-payment-worker.service');
  const { sweepMemberPayoutPilot } = await import('@/lib/services/member-payout-b2c-pilot.service');
  const [result] = await Promise.all([
    replayUnprocessedCallbacks(),
    replayGroupPaymentResults().catch(() => logger.error('[group-payments] result recovery interrupted')),
    sweepWhatsAppPayments(),
    sweepMemberPayoutPilot().catch(() => logger.error('[member-payout-b2c] recovery sweep interrupted')),
  ]);
  return { message: 'M-Pesa callback DLQ replay complete', ...flattenResult(result) };
}

/**
 * Detects completed inbound C2B paybill transactions with no domain record
 * (contribution/loan repayment/invoice payment) and queues them into
 * mpesa_unrouted for treasurer resolution. Before this, the only caller was
 * a manual, authenticated HTTP endpoint — it had run exactly once in the
 * platform's lifetime (2026-07-29, five and a half weeks before this job
 * type was added). Fully idempotent (mpesa_unrouted.receipt is UNIQUE), so
 * hourly scheduling carries no correctness risk (docs/audits/
 * optimization-2026-09).
 */
async function handleMpesaPaybillSweep(): Promise<HandlerResult> {
  const { sweepPaybillTransactions } = await import('@/lib/services/mpesa.service');
  const result = await sweepPaybillTransactions(null, null);
  return { message: 'M-Pesa paybill sweep complete', ...flattenResult(result) };
}

async function handleMpesaReconcileCharges(): Promise<HandlerResult> {
  const { reconcileCharges } = await import('@/lib/services/mpesa.service');
  const result = await reconcileCharges();
  return { message: 'M-Pesa charge backfill complete', ...flattenResult(result) };
}

async function handleMpesaDailyReport(): Promise<HandlerResult> {
  const { sendDailyMpesaReconReports } = await import('@/lib/services/mpesa-reports.service');
  const result = await sendDailyMpesaReconReports();
  return { message: 'M-Pesa daily report sent', ...flattenResult(result) };
}

async function handleMpesaBalanceSnapshot(): Promise<HandlerResult> {
  // One Account Balance query returns every sub-account balance via the async
  // callback (handleBalanceResult persists it). Fired once daily per group that
  // has officers; here we trigger a single org-level query.
  const { queryAccountBalance } = await import('@/lib/services/daraja.service');
  await queryAccountBalance();
  return { message: 'M-Pesa balance snapshot requested' };
}

async function handleOutboxDispatch(): Promise<HandlerResult> {
  const { dispatchOutboxEvents } = await import('@/lib/services/outbox.service');
  const result = await dispatchOutboxEvents();
  return { message: 'Outbox dispatched', ...flattenResult(result) };
}

async function handlePaymentOrphanMonitor(): Promise<HandlerResult> {
  const { findSpineOrphans } = await import('@/lib/services/outbox.service');
  const { raiseStaffAlert, clearStaffAlert } = await import('@/lib/services/staff-alerts');
  const result = await findSpineOrphans();

  // findSpineOrphans' own comment calls its logger.error "the paging signal".
  // It pages nobody: nothing consumes logger.error (SMS-REAUDIT-2026-09-02 F2,
  // and T3-4 item 1 still open pending a Sentry decision). Completed money
  // that never reached a ledger is the single condition this platform most
  // needs a human to see, and it has been silent since it was written.
  let alerted = false;
  if (result.count === 0) {
    await clearStaffAlert('payment_spine_orphans');
  } else {
    alerted = await raiseStaffAlert({
      key: 'payment_spine_orphans',
      subject: `${result.count} completed payment(s) never reached a ledger`,
      body:
        'These payments are marked completed and were never allocated, so real money has ' +
        'arrived and the books do not show it. This is not self-correcting: the allocation ' +
        'engine will not revisit them, and nothing else will notice.',
      details: { count: result.count, samples: result.samples },
    });
  }

  return {
    message:
      result.count === 0
        ? 'Payment spine: no orphans'
        : `Payment spine: ${result.count} ORPHANED payment(s) — ` + (alerted ? 'staff emailed' : 'already reported'),
    orphans: result.count,
    alerted,
  };
}

async function handlePaymentRequestsExpire(): Promise<HandlerResult> {
  const { expireDueRequests } = await import('@/lib/services/payment-requests.service');
  const result = await expireDueRequests();
  return { message: 'Payment requests expiry sweep complete', ...result };
}

/**
 * Stuck-payout monitor across every outbound money path. All three share the
 * same limitation (Safaricom offers no generic "query by conversation ID"
 * without a receipt), so none of them can auto-resolve — the job's job is to
 * make sure money never sits in an unknown state *silently*. Each is logged
 * by its own service; this handler aggregates the counts for the run record.
 */
async function handleDisbursementOrphanMonitor(): Promise<HandlerResult> {
  const { findStuckDisbursements } = await import('@/lib/services/disbursements.service');
  const { findStuckSettlements } = await import('@/lib/services/settlements.service');
  const { findStuckVendorPayments } = await import('@/lib/services/vendor-payments.service');
  const { findStuckCampaignWithdrawals } = await import('@/lib/services/campaign-withdrawals.service');

  const [disbursements, settlements, vendorPayments, campaignWithdrawals] = await Promise.all([
    findStuckDisbursements(),
    findStuckSettlements(),
    findStuckVendorPayments(),
    findStuckCampaignWithdrawals(),
  ]);
  const total = disbursements.count + settlements.count + vendorPayments.count + campaignWithdrawals.count;

  // Money that left the platform and never confirmed. None of these three can
  // auto-resolve — Safaricom offers no query-by-conversation-ID without a
  // receipt — so the job's only job is making sure it is never silent.
  const { raiseStaffAlert, clearStaffAlert } = await import('@/lib/services/staff-alerts');
  let alerted = false;
  if (total === 0) {
    await clearStaffAlert('stuck_outbound_payments');
  } else {
    alerted = await raiseStaffAlert({
      key: 'stuck_outbound_payments',
      subject: `${total} outbound payout(s) stuck with no confirmation`,
      body:
        'Money was dispatched and never confirmed. None of these resolve themselves — ' +
        'Safaricom cannot be queried by conversation ID without a receipt — so each has to be ' +
        'checked against the Safaricom statement by hand.',
      details: {
        disbursements: disbursements.count,
        settlements: settlements.count,
        vendorPayments: vendorPayments.count,
        campaignWithdrawals: campaignWithdrawals.count,
      },
    });
  }

  return {
    message:
      total === 0
        ? 'Outbound payments: no stuck payouts'
        : `Outbound payments: ${total} STUCK payout(s) — ` + (alerted ? 'staff emailed' : 'already reported'),
    stuck: total,
    stuckDisbursements: disbursements.count,
    stuckSettlements: settlements.count,
    stuckVendorPayments: vendorPayments.count,
    stuckCampaignWithdrawals: campaignWithdrawals.count,
    alerted,
  };
}

async function handleAccountingBalanceDrift(): Promise<HandlerResult> {
  const { detectBalanceDrift } = await import('@/lib/services/accounting.service');
  const { raiseStaffAlert, clearStaffAlert } = await import('@/lib/services/staff-alerts');
  const result = await detectBalanceDrift();

  // A stored account balance disagreeing with the sum of its own journal lines
  // means the ledger no longer adds up. Reported, never repaired — same rule
  // as the SMS credit ledger, and for the same reason: deciding which side is
  // true is a judgment about somebody's money.
  let alerted = false;
  if (result.driftsFound === 0) {
    await clearStaffAlert('accounting_balance_drift');
  } else {
    alerted = await raiseStaffAlert({
      key: 'accounting_balance_drift',
      subject: `${result.driftsFound} account balance(s) disagree with their journal lines`,
      body:
        'A stored balance and the sum of its own journal lines no longer agree, so the ledger ' +
        'does not add up. Deciding which side is correct is a judgment about real money and ' +
        'is deliberately left to a person.',
      details: { accountsChecked: result.accountsChecked, driftsFound: result.driftsFound },
    });
  }

  return {
    message:
      result.driftsFound === 0
        ? `Balance drift audit clean (${result.accountsChecked} accounts)`
        : `Balance drift: ${result.driftsFound}/${result.accountsChecked} accounts disagree — ` +
          (alerted ? 'staff emailed' : 'already reported'),
    ...result,
    alerted,
  };
}

async function handleGLCashReconciliation(): Promise<HandlerResult> {
  const { reconcileGLCashToMpesaBalance } = await import('@/lib/services/accounting.service');
  const result = await reconcileGLCashToMpesaBalance();
  const message = {
    ok: 'GL cash reconciliation: matches the real M-Pesa balance',
    mismatch: `GL cash reconciliation: MISMATCH — GL ${result.glCashTotal} vs M-Pesa ${result.mpesaBalance} (diff ${result.difference}) — investigate`,
    no_snapshot: 'GL cash reconciliation: no balance snapshot available yet',
    stale_snapshot: `GL cash reconciliation: latest balance snapshot is stale (${result.snapshotAge} old) — skipped`,
  }[result.status];

  // A mismatch means the books and the actual float disagree about how much
  // money exists. 'no_snapshot'/'stale_snapshot' are NOT alerted: those say
  // the check could not run, which is an operational gap rather than a
  // discrepancy, and alerting on them would train the reader to ignore this.
  const { raiseStaffAlert, clearStaffAlert } = await import('@/lib/services/staff-alerts');
  let alerted = false;
  if (result.status === 'mismatch') {
    alerted = await raiseStaffAlert({
      key: 'gl_cash_mismatch',
      subject: 'GL cash does not match the real M-Pesa balance',
      body:
        'The general ledger and the actual M-Pesa float disagree about how much money exists. ' +
        'One of them is wrong and only a person can decide which.',
      details: {
        glCashTotal: result.glCashTotal,
        mpesaBalance: result.mpesaBalance,
        difference: result.difference,
      },
    });
  } else if (result.status === 'ok') {
    await clearStaffAlert('gl_cash_mismatch');
  }

  return { message, ...result, alerted };
}

// ── Governance handler ────────────────────────────────────────

async function handleGovernanceComputeMetrics(payload?: Record<string, unknown>): Promise<HandlerResult> {
  const { computeGovernanceForAllGroups } = await import('@/lib/services/governance.service');
  // asOf defaults to today; a payload override lets a manual/backfill run
  // target a specific period-end date.
  const asOf = typeof payload?.asOf === 'string' ? payload.asOf : new Date().toISOString().slice(0, 10);
  const result = await computeGovernanceForAllGroups(asOf);
  return {
    message: `governance metrics computed for ${result.succeeded}/${result.groups} groups (${result.alertsRaised} alerts raised, ${result.failed} failed)`,
    ...result,
  };
}

// ── Cleanup handler ───────────────────────────────────────────

async function handleCleanupExpiredTokens(): Promise<HandlerResult> {
  const { rowCount } = await pool.query(`DELETE FROM refresh_tokens WHERE expires_at < NOW()`);
  return { message: 'Expired refresh tokens removed', deleted: rowCount ?? 0 };
}

/**
 * Was a bare `await pruneOldJobs(30)` fired directly inside enqueueTimeBasedJobs,
 * bypassing the safe()/dedup_key mechanism every other entry uses — so it ran
 * on all 12 five-minute ticks of its hour instead of once (docs/audits/
 * optimization-2026-09). Routing it through the job queue with a monthly
 * dedup key fixes that, and also prunes job_logs, which has no retention of
 * its own and grows unbounded (451k+ inserts observed, mostly content-free
 * "started" rows).
 */
async function handleCleanupOldJobs(): Promise<HandlerResult> {
  const { pruneOldJobs, pruneOldJobLogs } = await import('./db');
  const [queueDeleted, logsDeleted] = await Promise.all([pruneOldJobs(30), pruneOldJobLogs(7)]);
  return {
    message: 'Old job_queue and job_logs rows pruned',
    queueDeleted,
    logsDeleted,
  };
}

// ── Notification handlers (E10.2) ─────────────────────────────

async function handleLoanDueAlerts(job: Job): Promise<HandlerResult> {
  const { renderBuiltin, TEMPLATE_KEYS } = await import('@/lib/sms/templates');
  const { sendOnce } = await import('@/lib/services/reminder.service');

  // Discrete day-offset stages, not a rolling "within 3 days OR overdue"
  // window — reminder_dispatch_log dedupes per stage via sendOnce(), so a
  // given installment is only ever notified once per stage no matter how
  // many days this daily cron runs while it sits in 'pending'. Overdue
  // buckets are ranges (not exact days) so a missed cron tick still catches
  // the stage on the next run instead of skipping it silently.
  // The platform paybill, from its single home in lib/sms/templates.ts. This
  // was one of three identical copies of the same env chain.
  const { platformPaybill } = await import('@/lib/sms/templates');
  const paybill = platformPaybill();

  const { rows } = await pool.query<{
    repayment_id: string;
    group_id: string;
    member_id: string;
    phone: string;
    first_name: string;
    total_due: string;
    closing_balance: string;
    due_date: string;
    penalty_amount: string;
    days_until_due: number;
    reminder_stage: string;
    membership_no: string;
  }>(
    `WITH candidates AS (
       SELECT lr.id AS repayment_id, lr.group_id, lr.member_id, m.phone, m.first_name,
              lr.total_due, lr.closing_balance,
              to_char(lr.due_date, 'DD Mon YYYY') AS due_date,
              lr.penalty_amount,
              (lr.due_date - CURRENT_DATE)::int AS days_until_due,
              gm.membership_no
         FROM loan_repayments lr
         JOIN loans   l  ON l.id   = lr.loan_id
         JOIN members m  ON m.id   = lr.member_id
         JOIN groups  g  ON g.id   = lr.group_id
         JOIN group_members gm
           ON gm.group_id = lr.group_id AND gm.member_id = lr.member_id
        WHERE lr.status = 'pending'
          AND g.status  = 'active'
          AND gm.status = 'active'
          AND m.phone IS NOT NULL AND m.phone <> ''
          AND lr.due_date <= CURRENT_DATE + INTERVAL '3 days'
     ),
     staged AS (
       SELECT *,
         CASE
           WHEN days_until_due = 3              THEN 'due_3_days'
           WHEN days_until_due = 0               THEN 'due_today'
           WHEN days_until_due BETWEEN -6  AND -3 THEN 'overdue_3_days'
           WHEN days_until_due BETWEEN -13 AND -7 THEN 'overdue_7_days'
           WHEN days_until_due <= -14              THEN 'overdue_14_days'
         END AS reminder_stage
       FROM candidates
     )
     SELECT * FROM staged
      WHERE reminder_stage IS NOT NULL
      ORDER BY days_until_due ASC
      LIMIT 500`,
  );

  if (rows.length === 0) {
    return { message: 'Loan-due alerts: no candidates', attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }

  let sent = 0,
    skipped = 0,
    failed = 0;
  for (const r of rows) {
    const overdue = r.days_until_due < 0;
    // 'L' — loan repayment — the same product-suffix convention
    // parseAccountRef()/composeMembershipNo() already document
    // (lib/utils/membership-no.ts) and the one-off Fionas disbursement SMS
    // already used by hand (scripts/send-fionas-disbursement-sms.ts).
    const accountNumber = `${r.membership_no}L`;
    const body = overdue
      ? renderBuiltin(TEMPLATE_KEYS.LOAN_OVERDUE, {
          first_name: r.first_name,
          amount: r.total_due,
          penalty_amount: r.penalty_amount,
          paybill,
          account_number: accountNumber,
        })
      : renderBuiltin(TEMPLATE_KEYS.LOAN_REPAYMENT_DUE, {
          first_name: r.first_name,
          amount: r.total_due,
          due_date: r.due_date,
          balance: r.closing_balance,
          paybill,
          account_number: accountNumber,
        });

    const result = await sendOnce({
      groupId: r.group_id,
      memberId: r.member_id,
      phone: r.phone,
      body,
      referenceType: 'loan_repayment',
      referenceId: r.repayment_id,
      reminderStage: r.reminder_stage,
      jobExecutionId: job.id,
      // Phase 2b (docs/messaging/UNIFIED_MESSAGING_ARCHITECTURE.md Decision B):
      // bundled allowance now exists, so this real send-path bills.
      billingMode: 'billed',
    });
    if (result.sent) sent++;
    // 'cooldown' is a DEFERRAL, not a failure (G26): the row stays
    // resumable and the next run sends it. Counting it as failed would
    // report an outage that isn't one.
    else if (result.status === 'already_sent' || result.status === 'already_suppressed' || result.status === 'cooldown')
      skipped++;
    else failed++;
  }

  return {
    message: `Loan-due alerts processed (${rows.length} candidates)`,
    attempted: rows.length,
    sent,
    skipped,
    failed,
  };
}

/**
 * Birthday SMS — the SMS half of sms_group_settings.auto_send_birthday
 * (docs/chama-reminder/CHAMA_REMINDER_ARCHITECTURE_INTEGRATION.md §6/Phase 1).
 * The birthday-email equivalent (member-email.service.ts's sendBirthdayEmails,
 * job email_birthday) sends unconditionally to every group; this one is
 * gated on the per-group opt-in column (DEFAULT false) since it's billed
 * (Decision B — bill everything) and a group shouldn't get charged for a
 * channel it never turned on.
 *
 * A member in N active groups with the setting on gets N separate messages,
 * one per group (billed to that group), matching how loan/contribution
 * reminders already work per-membership rather than per-person.
 *
 * reminder_stage encodes the current year so the same member's birthday
 * fires again next year — reminder_dispatch_log's UNIQUE constraint would
 * otherwise treat "this member's birthday" as a single lifetime event.
 * Deliberately no custom-template lookup (unlike sendTemplated()): this
 * mirrors handleLoanDueAlerts/handleContributionReminders's own pattern of
 * using renderBuiltin directly — per-group message customization here is
 * new scope, not part of finishing the already-half-built feature.
 */
async function handleSmsBirthdayReminders(job: Job): Promise<HandlerResult> {
  const { renderBuiltin, TEMPLATE_KEYS } = await import('@/lib/sms/templates');
  const { sendOnce } = await import('@/lib/services/reminder.service');

  const { rows } = await pool.query<{
    membership_id: string;
    member_id: string;
    group_id: string;
    phone: string;
    first_name: string;
    group_name: string;
  }>(
    // gm.id (the membership row), not m.id, is the reference_id — same
    // reasoning as handleContributionReminders: reminder_dispatch_log's
    // UNIQUE constraint is (reference_type, reference_id, reminder_stage)
    // with no group_id in the key, so a member in two opted-in groups keyed
    // on member_id would have the second group's claim collide with the
    // first (already 'sent') and silently never send/bill. gm.id is unique
    // per (group, member), so each membership gets its own claim.
    `SELECT gm.id AS membership_id, m.id AS member_id, gm.group_id, m.phone, m.first_name, g.name AS group_name
       FROM members m
       JOIN group_members gm ON gm.member_id = m.id
       JOIN groups  g        ON g.id = gm.group_id
       JOIN sms_group_settings sgs ON sgs.group_id = gm.group_id
      WHERE gm.status = 'active'
        AND g.status  = 'active'
        AND sgs.auto_send_birthday = true
        AND m.phone IS NOT NULL AND m.phone <> ''
        AND m.date_of_birth IS NOT NULL
        AND EXTRACT(MONTH FROM m.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE)
        AND EXTRACT(DAY   FROM m.date_of_birth) = EXTRACT(DAY   FROM CURRENT_DATE)
      ORDER BY gm.group_id, m.id
      LIMIT 1000`,
  );

  if (rows.length === 0) {
    return { message: 'Birthday SMS: no candidates', attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const currentYear = new Date().getUTCFullYear();
  let sent = 0,
    skipped = 0,
    failed = 0;

  for (const r of rows) {
    const body = renderBuiltin(TEMPLATE_KEYS.BIRTHDAY, {
      first_name: r.first_name,
      group_name: r.group_name,
    });

    const result = await sendOnce({
      groupId: r.group_id,
      memberId: r.member_id,
      phone: r.phone,
      body,
      referenceType: 'birthday',
      referenceId: r.membership_id,
      reminderStage: `birthday:${currentYear}`,
      jobExecutionId: job.id,
      billingMode: 'billed',
    });
    if (result.sent) sent++;
    // 'cooldown' is a DEFERRAL, not a failure (G26): the row stays
    // resumable and the next run sends it. Counting it as failed would
    // report an outage that isn't one.
    else if (result.status === 'already_sent' || result.status === 'already_suppressed' || result.status === 'cooldown')
      skipped++;
    else failed++;
  }

  return {
    message: `Birthday SMS processed (${rows.length} candidates)`,
    attempted: rows.length,
    sent,
    skipped,
    failed,
  };
}

async function handleContributionReminders(job: Job): Promise<HandlerResult> {
  const { platformPaybill } = await import('@/lib/sms/templates');
  const { sendOnce } = await import('@/lib/services/reminder.service');
  const { buildStatementMessage } = await import('@/lib/sms/contribution-statement');

  // Active members of active groups whose group has configured a
  // contribution_plan policy (lib/services/contribution-plan.service.ts —
  // monthlyContribution and/or welfareAmount > 0), and who are running a
  // real balance: for each closed calendar month since the LATER of (their
  // join date, the plan's effective_from — capped at 24 months back so an
  // old plan doesn't manufacture years of phantom arrears), the shortfall
  // between what the plan expects and what contributions/welfare_pool_
  // contributions actually show as paid that month. A group that never
  // configured amounts contributes zero rows here — the CTE's own filter
  // excludes it before any per-member arithmetic runs.
  const { rows } = await pool.query<ContributionStatementRow>(
    `WITH plans AS (
       SELECT p.group_id,
              COALESCE((p.value->>'monthlyContribution')::numeric, 0) AS monthly_contribution,
              COALESCE((p.value->>'welfareAmount')::numeric, 0)       AS welfare_amount,
              p.effective_from
         FROM policies p
        WHERE p.is_active AND p.domain = 'contribution_plan' AND p.policy_key = 'amounts'
          AND p.group_id IS NOT NULL
          AND (COALESCE((p.value->>'monthlyContribution')::numeric, 0) > 0
               OR COALESCE((p.value->>'welfareAmount')::numeric, 0) > 0)
     ),
     candidates AS (
       SELECT gm.id AS membership_id, gm.group_id, gm.member_id, gm.membership_no, gm.joined_at,
              m.phone, m.first_name, g.name AS group_name,
              pl.monthly_contribution, pl.welfare_amount, pl.effective_from
         FROM group_members gm
         JOIN members m  ON m.id = gm.member_id
         JOIN groups  g  ON g.id = gm.group_id
         JOIN plans   pl ON pl.group_id = gm.group_id
        WHERE gm.status = 'active'
          AND g.status  = 'active'
          AND m.phone IS NOT NULL AND m.phone <> ''
     ),
     bounds AS (
       SELECT c.*,
              GREATEST(
                date_trunc('month', GREATEST(c.joined_at::timestamptz, c.effective_from)),
                date_trunc('month', CURRENT_DATE) - INTERVAL '24 months'
              ) AS start_month,
              date_trunc('month', CURRENT_DATE) - INTERVAL '1 month' AS last_month
         FROM candidates c
     ),
     months AS (
       SELECT b.membership_id, gs.month_start
         FROM bounds b
         CROSS JOIN LATERAL generate_series(b.start_month, b.last_month, INTERVAL '1 month') AS gs(month_start)
        WHERE b.start_month <= b.last_month
     ),
     contrib_paid AS (
       SELECT member_id, group_id, date_trunc('month', contribution_date) AS month_start, SUM(amount) AS paid
         FROM contributions
        WHERE status = 'completed'
          AND group_id IN (SELECT group_id FROM plans)
          AND contribution_date >= date_trunc('month', CURRENT_DATE) - INTERVAL '24 months'
        GROUP BY 1, 2, 3
     ),
     welfare_paid AS (
       SELECT member_id, group_id,
              date_trunc('month', COALESCE(make_date(period_year, period_month, 1), created_at::date)) AS month_start,
              SUM(amount) AS paid
         FROM welfare_pool_contributions
        WHERE scheme_id IS NULL AND group_id IN (SELECT group_id FROM plans)
          AND created_at >= date_trunc('month', CURRENT_DATE) - INTERVAL '25 months'
        GROUP BY 1, 2, 3
     ),
     -- Lifetime totals, deliberately UNCAPPED unlike contrib_paid/welfare_paid
     -- above (those are windowed to keep the arrears scan bounded). This is a
     -- display figure ("paid so far"), not an arrears input, so it should
     -- reflect everything the member has ever paid into this group.
     lifetime_contrib AS (
       SELECT member_id, group_id, SUM(amount) AS paid
         FROM contributions
        WHERE status = 'completed' AND group_id IN (SELECT group_id FROM plans)
        GROUP BY 1, 2
     ),
     lifetime_welfare AS (
       SELECT member_id, group_id, SUM(amount) AS paid
         FROM welfare_pool_contributions
        WHERE group_id IN (SELECT group_id FROM plans)
        GROUP BY 1, 2
     ),
     -- Group-wide "balance" — deliberately the SIMPLE definition (money in
     -- minus the platform's own charges), not a pull from the double-entry
     -- accounting ledger (accounts/journal_entries): most groups using this
     -- reminder job have never touched that module, and this figure only
     -- needs to be roughly right, not audit-grade.
     group_income AS (
       SELECT group_id, SUM(amount) AS total FROM contributions
        WHERE status = 'completed' AND group_id IN (SELECT group_id FROM plans)
        GROUP BY 1
     ),
     group_welfare_income AS (
       SELECT group_id, SUM(amount) AS total FROM welfare_pool_contributions
        WHERE group_id IN (SELECT group_id FROM plans)
        GROUP BY 1
     ),
     -- credits_deducted - credits_from_allowance: only the PAID portion of
     -- usage costs the group anything; allowance-covered sends are free.
     -- Priced at the current sms_rate — this is an approximation for any
     -- usage billed under a since-changed rate, acceptable for the same
     -- "roughly right" reason as above.
     group_sms_cost AS (
       SELECT u.group_id, SUM(u.credits_deducted - u.credits_from_allowance) * COALESCE(MAX(s.sms_rate), 0) AS total
         FROM sms_usage_logs u
         LEFT JOIN subscriptions s ON s.group_id = u.group_id AND s.status = 'active'
        WHERE u.group_id IN (SELECT group_id FROM plans) AND u.credits_deducted > 0
        GROUP BY u.group_id
     ),
     -- Whole calendar months since the current subscription started (the
     -- starting month itself counts as billed), at its current monthly_fee —
     -- not a reconstruction of past plan changes. Calendar-month arithmetic
     -- (date_trunc + age), not a fixed-seconds-per-month division: months are
     -- 28-31 days, so a seconds-based approximation drifts depending on which
     -- calendar months are actually elapsed.
     group_subscription_cost AS (
       SELECT group_id,
              monthly_fee * (
                EXTRACT(YEAR  FROM age(date_trunc('month', NOW()), date_trunc('month', started_at))) * 12
              + EXTRACT(MONTH FROM age(date_trunc('month', NOW()), date_trunc('month', started_at)))
              + 1
              ) AS total
         FROM subscriptions
        WHERE status = 'active' AND group_id IN (SELECT group_id FROM plans)
     )
     SELECT b.membership_id, b.group_id, b.member_id, b.phone, b.first_name, b.membership_no, b.group_name,
            COALESCE(SUM(GREATEST(b.monthly_contribution - COALESCE(cp.paid, 0), 0)), 0)::text AS outstanding_contribution,
            COUNT(*) FILTER (WHERE b.monthly_contribution > 0 AND COALESCE(cp.paid, 0) < b.monthly_contribution)::int AS contribution_months,
            COALESCE(SUM(GREATEST(b.welfare_amount - COALESCE(wp.paid, 0), 0)), 0)::text AS outstanding_welfare,
            COUNT(*) FILTER (WHERE b.welfare_amount > 0 AND COALESCE(wp.paid, 0) < b.welfare_amount)::int AS welfare_months,
            -- lc/lw join one constant row per (member, group) onto every
            -- per-month row produced by the months CTE above; MAX (not SUM)
            -- collapses that back to the single lifetime figure instead of
            -- multiplying it by however many months are in the arrears window.
            COALESCE(MAX(lc.paid), 0)::text AS total_contributed,
            COALESCE(MAX(lw.paid), 0)::text AS total_welfare_contributed,
            -- Same MAX-collapse trick as lc/lw, keyed by group_id alone —
            -- every member of the same group gets the identical figure.
            (COALESCE(MAX(gi.total), 0) + COALESCE(MAX(gw.total), 0)
             - COALESCE(MAX(gsc.total), 0) - COALESCE(MAX(gsub.total), 0))::text AS group_balance
       FROM bounds b
       JOIN months mo ON mo.membership_id = b.membership_id
       LEFT JOIN contrib_paid cp ON cp.member_id = b.member_id AND cp.group_id = b.group_id AND cp.month_start = mo.month_start
       LEFT JOIN welfare_paid wp ON wp.member_id = b.member_id AND wp.group_id = b.group_id AND wp.month_start = mo.month_start
       LEFT JOIN lifetime_contrib lc ON lc.member_id = b.member_id AND lc.group_id = b.group_id
       LEFT JOIN lifetime_welfare lw ON lw.member_id = b.member_id AND lw.group_id = b.group_id
       LEFT JOIN group_income gi ON gi.group_id = b.group_id
       LEFT JOIN group_welfare_income gw ON gw.group_id = b.group_id
       LEFT JOIN group_sms_cost gsc ON gsc.group_id = b.group_id
       LEFT JOIN group_subscription_cost gsub ON gsub.group_id = b.group_id
      GROUP BY b.membership_id, b.group_id, b.member_id, b.phone, b.first_name, b.membership_no, b.group_name
     HAVING COALESCE(SUM(GREATEST(b.monthly_contribution - COALESCE(cp.paid, 0), 0)), 0)
          + COALESCE(SUM(GREATEST(b.welfare_amount - COALESCE(wp.paid, 0), 0)), 0) > 0
      ORDER BY b.group_id, b.member_id
      LIMIT 1000`,
  );

  if (rows.length === 0) {
    return { message: 'Contribution reminders: no candidates', attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const paybill = platformPaybill();
  const periodKey = new Date().toISOString().slice(0, 7); // YYYY-MM — re-sends monthly while arrears persist.

  let sent = 0,
    skipped = 0,
    failed = 0;
  for (const r of rows) {
    const result = await sendOnce({
      groupId: r.group_id,
      memberId: r.member_id,
      phone: r.phone,
      body: buildStatementMessage(r, paybill),
      referenceType: 'contribution_statement',
      referenceId: r.membership_id,
      reminderStage: `balance:${periodKey}`,
      jobExecutionId: job.id,
      // Phase 2b (docs/messaging/UNIFIED_MESSAGING_ARCHITECTURE.md Decision B):
      // bundled allowance now exists, so this real send-path bills.
      billingMode: 'billed',
    });
    if (result.sent) sent++;
    // 'cooldown' is a DEFERRAL, not a failure (G26): the row stays
    // resumable and the next run sends it. Counting it as failed would
    // report an outage that isn't one.
    else if (result.status === 'already_sent' || result.status === 'already_suppressed' || result.status === 'cooldown')
      skipped++;
    else failed++;
  }

  return {
    message: `Contribution reminders processed (${rows.length} candidates)`,
    attempted: rows.length,
    sent,
    skipped,
    failed,
  };
}

async function handleWeeklySavingsUpdate(job: Job): Promise<HandlerResult> {
  const { platformPaybill } = await import('@/lib/sms/templates');
  const { sendOnce } = await import('@/lib/services/reminder.service');
  const { buildWeeklySavingsUpdateMessage } = await import('@/lib/sms/weekly-savings-update');

  // Unlike handleContributionReminders above, this reaches EVERY active
  // member of EVERY active group — there is no "has this group configured a
  // plan" filter. weekly_targets resolves the effective per-week target the
  // same way configuration.service.ts's cascade would (group override wins
  // over the platform-wide row seeded by migration 207), via DISTINCT ON +
  // ORDER BY preferring the group-specific row when both exist.
  const { rows } = await pool.query<WeeklySavingsUpdateRow>(
    `WITH weekly_targets AS (
       SELECT DISTINCT ON (g.id) g.id AS group_id, g.created_at AS group_created_at,
              COALESCE((p.value->>'weeklyContribution')::numeric, 200) AS weekly_amount
         FROM groups g
         LEFT JOIN policies p
           ON p.domain = 'weekly_contribution_default' AND p.policy_key = 'amount' AND p.is_active
          AND (p.group_id = g.id OR p.group_id IS NULL)
        WHERE g.status = 'active'
        ORDER BY g.id, (p.group_id IS NOT NULL) DESC
     ),
     candidates AS (
       SELECT gm.id AS membership_id, gm.group_id, gm.member_id, gm.membership_no, gm.joined_at,
              m.phone, m.first_name, g.name AS group_name,
              wt.weekly_amount, wt.group_created_at
         FROM group_members gm
         JOIN members m  ON m.id = gm.member_id
         JOIN groups  g  ON g.id = gm.group_id
         JOIN weekly_targets wt ON wt.group_id = gm.group_id
        WHERE gm.status = 'active'
          AND g.status  = 'active'
          AND m.phone IS NOT NULL AND m.phone <> ''
     ),
     bounds AS (
       SELECT c.*,
              date_trunc('week', GREATEST(c.joined_at::timestamptz, c.group_created_at)) AS start_week,
              date_trunc('week', CURRENT_DATE) - INTERVAL '1 week' AS last_week
         FROM candidates c
     ),
     weeks AS (
       SELECT b.membership_id, gs.week_start
         FROM bounds b
         CROSS JOIN LATERAL generate_series(b.start_week, b.last_week, INTERVAL '1 week') AS gs(week_start)
        WHERE b.start_week <= b.last_week
     ),
     contrib_paid_by_week AS (
       SELECT member_id, group_id, date_trunc('week', contribution_date) AS week_start, SUM(amount) AS paid
         FROM contributions
        WHERE status = 'completed'
        GROUP BY 1, 2, 3
     ),
     -- Lifetime, gross, uncapped — never netted against SMS/subscription
     -- costs (that netting is group_balance's job in contribution-statement.ts).
     lifetime_contrib AS (
       SELECT member_id, group_id, SUM(amount) AS total FROM contributions WHERE status = 'completed' GROUP BY 1, 2
     ),
     group_lifetime_contrib AS (
       SELECT group_id, SUM(amount) AS total FROM contributions WHERE status = 'completed' GROUP BY 1
     )
     SELECT b.membership_id, b.group_id, b.member_id, b.phone, b.first_name, b.membership_no, b.group_name,
            COALESCE(SUM(GREATEST(b.weekly_amount - COALESCE(cp.paid, 0), 0)), 0)::text AS outstanding,
            -- Same MAX-collapse as contribution-statement.ts's lc/lw: these
            -- are constants per (member, group) or per group, joined onto
            -- every per-week row the weeks CTE above produces.
            COALESCE(MAX(lc.total), 0)::text AS total_contributed,
            COALESCE(MAX(glc.total), 0)::text AS group_total_saved
       FROM bounds b
       JOIN weeks w ON w.membership_id = b.membership_id
       LEFT JOIN contrib_paid_by_week cp ON cp.member_id = b.member_id AND cp.group_id = b.group_id AND cp.week_start = w.week_start
       LEFT JOIN lifetime_contrib lc ON lc.member_id = b.member_id AND lc.group_id = b.group_id
       LEFT JOIN group_lifetime_contrib glc ON glc.group_id = b.group_id
      GROUP BY b.membership_id, b.group_id, b.member_id, b.phone, b.first_name, b.membership_no, b.group_name
      ORDER BY b.group_id, b.member_id
      LIMIT 2000`,
  );

  if (rows.length === 0) {
    return { message: 'Weekly savings update: no candidates', attempted: 0, sent: 0, skipped: 0, failed: 0 };
  }

  const paybill = platformPaybill();
  // ISO week, not calendar date — this must stay IDENTICAL across however
  // many ticks it takes to drain one week's candidates (the continuation
  // enqueued below reuses the same stage so sendOnce's own idempotency
  // still applies; a date-based key here would silently re-arm every
  // candidate's dedup the moment a run crossed midnight). Nairobi-shifted to
  // match the week the scheduled trigger itself keyed on (lib/jobs/index.ts).
  const weekKey = toIsoWeekKey(new Date(Date.now() + 3 * 60 * 60 * 1000));

  // Unbounded loops over outbound SMS calls can exceed the job tick's own
  // time budget well before the whole candidate list is reached — confirmed
  // live 2026-10-03: this exact job got killed mid-loop at 22 of ~39
  // candidates, left stuck in 'processing' until manually recovered. Same
  // tickBudgetExhausted() guard already used by sms.service.ts's
  // pollPendingDlrs/retryFailures loops for the identical reason (see
  // lib/jobs/deadline.ts). Unlike those two — which are scheduled every 5
  // minutes regardless, so "next tick" already retries whatever's left —
  // this job only fires once a week, so stopping early must also enqueue
  // its own continuation or the remaining candidates would silently wait a
  // full week.
  const SEND_CALL_BUDGET_MS = 21_000;
  let stoppedEarly = false;

  let sent = 0,
    skipped = 0,
    failed = 0,
    attempted = 0;
  for (const r of rows) {
    if (tickBudgetExhausted(SEND_CALL_BUDGET_MS)) {
      stoppedEarly = true;
      break;
    }
    attempted++;
    const result = await sendOnce({
      groupId: r.group_id,
      memberId: r.member_id,
      phone: r.phone,
      body: buildWeeklySavingsUpdateMessage(r, paybill),
      referenceType: 'weekly_savings_update',
      referenceId: r.membership_id,
      reminderStage: `weekly:${weekKey}`,
      jobExecutionId: job.id,
      billingMode: 'billed',
    });
    if (result.sent) sent++;
    else if (result.status === 'already_sent' || result.status === 'already_suppressed' || result.status === 'cooldown')
      skipped++;
    else failed++;
  }

  if (stoppedEarly) {
    const { insertJob } = await import('./db');
    // No dedup_key: this is a continuation of the SAME week's batch, not a
    // second weekly trigger — sendOnce's own (referenceId, reminderStage)
    // idempotency is what actually prevents re-sending to anyone already
    // reached, exactly as it does across this job's normal weekly runs.
    await insertJob('notify_weekly_savings_update', {}, { priority: 5 });
  }

  return {
    message:
      `Weekly savings update processed (${attempted} of ${rows.length} candidates)` +
      (stoppedEarly ? ' — stopped early: tick budget, continuation enqueued' : ''),
    attempted,
    sent,
    skipped,
    failed,
  };
}

// ── SMS dispatch handler ──────────────────────────────────────

// Above this many recipients, fan out via QStash instead of one in-process
// loop — see the handler's own doc comment (SMS_MESSAGING_AUDIT_2026-08.md
// H3 / SMS-007/SMS-015). 100 keeps a single-chunk (unchunked) campaign
// comfortably inside the current provider-batch size (sendBulkCampaign's
// own internal batchSize is 200) while giving genuinely large campaigns
// real per-chunk isolation.
const QSTASH_CHUNK_THRESHOLD = 100;
const QSTASH_CHUNK_SIZE = 50;

/**
 * Durable bulk/campaign SMS dispatch. Enqueued by /sms/bulk and /sms/campaign
 * so the provider calls survive serverless instance termination (the old
 * setImmediate path silently dropped them). Billing + opt-out + log creation
 * + provider dispatch all happen here, inside the retry-managed job.
 *
 * Chunking (closes SMS_MESSAGING_AUDIT_2026-08.md H3 / SMS-007/SMS-015 —
 * docs/messaging/UNIFIED_MESSAGING_ARCHITECTURE.md Phase 3 item 10):
 * above QSTASH_CHUNK_THRESHOLD recipients, this handler's job changes from
 * "dispatch every recipient" to "split into QSTASH_CHUNK_SIZE-recipient
 * chunks and publish each to QStash" (lib/queue/qstash.ts) — each chunk is
 * then delivered as its own independent call to /api/v1/workers/
 * sms-dispatch-chunk, with QStash's own per-chunk retry/DLQ budget instead
 * of one shared function-timeout for the whole campaign. If publishing
 * itself throws partway through, this handler throws too and job_queue
 * retries the WHOLE publish loop — safe because every chunk's dispatchKey
 * is `${jobId}:chunk:${i}`, stable across retries of this job, so a
 * chunk already delivered dedupes against itself exactly like the
 * unchunked path already dedupes a retried job (H3 below).
 *
 * Below the threshold — or when QStash isn't configured for this
 * environment (see lib/queue/qstash.ts's header comment) — dispatch is
 * unchanged: one direct sendBulkCampaign call, in-process, exactly as
 * before this existed.
 */
async function handleSmsBulkSend(payload: Record<string, unknown>, jobId: string): Promise<HandlerResult> {
  const { smsService, resolveRecipientVars } = await import('@/lib/services/sms.service');
  const phones = Array.isArray(payload.phones) ? (payload.phones as string[]) : [];
  if (!payload.groupId || phones.length === 0) {
    return { message: 'SMS bulk send skipped: no recipients', sent: 0, failed: 0 };
  }

  // Per-recipient template rendering happens HERE rather than at any of the
  // enqueue sites, because this handler is the one point all four bulk paths
  // funnel through (/sms/bulk, /sms/campaign's immediate send, and the
  // scheduler's two — processDueSmsSchedules and processDueScheduledCampaigns).
  // Rendering at enqueue time would have to be repeated at each, and the
  // immediate-campaign route in particular never did it — every campaign
  // written with a {{first_name}} placeholder has been delivering that text
  // literally. Resolving at dispatch time also means the names match current
  // membership, the same guarantee resolveSmsRecipients() already gives the
  // recipient list itself.
  //
  // Skipped entirely for messages with no placeholder — the overwhelmingly
  // common case — so an ordinary campaign costs no extra queries.
  const message = String(payload.message ?? '');
  // `message` is passed so the resolver can see whether the body asks for a
  // balance; it runs the extra aggregates only if it does. previewBulkSend
  // passes it too, and both MUST — a preview that resolved balances against a
  // dispatch that did not (or the reverse) would render different text and so
  // quote a different segment count from the one billed.
  const varsByPhone = message.includes('{{')
    ? await resolveRecipientVars(String(payload.groupId), phones, message)
    : undefined;

  // An organization-funded campaign carries its payer through the queue, so a
  // job retried after a restart still bills the organization, not the group.
  const payer =
    payload.fundedBy === 'organization' && payload.payerOrganizationId
      ? { type: 'organization' as const, organizationId: String(payload.payerOrganizationId) }
      : undefined;

  const campaignId = payload.campaignId ? String(payload.campaignId) : undefined;
  const senderId = payload.senderId ? String(payload.senderId) : undefined;
  const timeToSend = payload.timeToSend ? String(payload.timeToSend) : undefined;
  const referenceType = payload.referenceType ? String(payload.referenceType) : undefined;
  const referenceId = payload.referenceId ? String(payload.referenceId) : undefined;
  const sentBy = String(payload.sentBy ?? '');
  const groupId = String(payload.groupId);

  const { isQstashConfigured, publishSmsChunk } = await import('@/lib/queue/qstash');

  if (phones.length > QSTASH_CHUNK_THRESHOLD && isQstashConfigured()) {
    // Normalized up front: varsByPhone (resolveRecipientVars) is keyed by
    // normalizePhone() output, and sendBulkCampaign itself re-normalizes
    // whatever it receives anyway (idempotent), so sending already-normalized
    // numbers through the chunk payload changes nothing downstream — it just
    // makes the varsByPhone.get(p) lookup below actually match.
    const normalizedPhones = phones.map(normalizePhone);
    const chunks: string[][] = [];
    for (let i = 0; i < normalizedPhones.length; i += QSTASH_CHUNK_SIZE)
      chunks.push(normalizedPhones.slice(i, i + QSTASH_CHUNK_SIZE));

    for (let i = 0; i < chunks.length; i++) {
      const chunkPhones = chunks[i];
      const chunkVars = varsByPhone
        ? Object.fromEntries(chunkPhones.flatMap((p) => (varsByPhone.has(p) ? [[p, varsByPhone.get(p)!]] : [])))
        : undefined;

      await publishSmsChunk({
        jobId,
        chunkIndex: i,
        chunkCount: chunks.length,
        groupId,
        campaignId,
        phones: chunkPhones,
        message,
        senderId,
        timeToSend,
        referenceType,
        referenceId,
        sentBy,
        totalRecipientCount: phones.length,
        fundedBy: payer?.type === 'organization' ? 'organization' : undefined,
        payerOrganizationId: payer?.type === 'organization' ? payer.organizationId : undefined,
        varsByPhone: chunkVars,
      });
    }

    await emitSmsBulkActivity({
      jobId,
      groupId,
      sentBy,
      message,
      recipients: phones.length,
      chunks: chunks.length,
      campaignId,
    });
    return {
      message: `SMS bulk send chunked (${chunks.length} chunks published, ${phones.length} recipients)`,
      chunked: true,
      chunks: chunks.length,
      recipients: phones.length,
    };
  }

  const result = await smsService.sendBulkCampaign({
    campaignId,
    phones,
    message,
    varsByPhone,
    senderId,
    timeToSend,
    groupId,
    sentBy,
    referenceType,
    referenceId,
    payer,
    // SMS_MESSAGING_AUDIT_2026-08.md H3 — job_queue.id is stable across
    // retries of the same job (only `attempts` changes), so it's a safe
    // dedup key for ad-hoc sends that carry no real campaignId. Harmless to
    // always pass: sendBulkCampaign prefers campaignId when both are set.
    dispatchBatchId: jobId,
  });

  await emitSmsBulkActivity({
    jobId,
    groupId,
    sentBy,
    message,
    recipients: phones.length,
    sent: result.sent,
    failed: result.failed,
    campaignId,
  });
  return {
    message: `SMS bulk send dispatched (${result.sent} sent, ${result.failed} failed)`,
    ...flattenResult(result),
  };
}

/**
 * Phase 9.2 — dispatch an approved marketing_campaigns SMS leg.
 *
 * Deliberately a separate handler from handleSmsBulkSend above rather than an
 * extension of it: that handler's completion-sync (syncCampaignCompletion)
 * targets sms_campaigns specifically by id, and marketing_campaigns is a
 * different table with its own status machine (draft/pending_review/
 * approved/rejected/sending/completed/cancelled, see migration 193) — reusing
 * the wrapper would mean either a silent no-op UPDATE against a nonexistent
 * sms_campaigns row (if campaignId were passed) or touching hardened,
 * production-scarred code to teach it a second completion target. Calling
 * smsService.sendBulkCampaign() directly — the same underlying function,
 * new orchestration on top — avoids both.
 *
 * Known scope limit: unlike handleSmsBulkSend, this does not fan out via
 * QStash above QSTASH_CHUNK_THRESHOLD — a marketing campaign to more than a
 * few hundred recipients could approach the function timeout. Safe for
 * typical group sizes; real QStash chunking for marketing_campaigns is a
 * follow-up, not this increment.
 */
async function handleMarketingCampaignSmsSend(payload: Record<string, unknown>, jobId: string): Promise<HandlerResult> {
  const { smsService } = await import('@/lib/services/sms.service');
  const { completeMarketingCampaignSend } = await import('@/lib/services/marketing-campaigns.service');

  const campaignId = String(payload.campaignId ?? '');
  const groupId = String(payload.groupId ?? '');
  const sentBy = String(payload.sentBy ?? '');
  const message = String(payload.message ?? '');
  const phones = Array.isArray(payload.phones) ? (payload.phones as string[]) : [];

  if (!campaignId || !groupId || phones.length === 0) {
    return {
      message: 'Marketing campaign SMS send skipped: missing campaign, group, or recipients',
      sent: 0,
      failed: 0,
    };
  }

  const result = await smsService.sendBulkCampaign({
    phones,
    message,
    groupId,
    sentBy,
    referenceType: 'marketing_campaign',
    referenceId: campaignId,
    dispatchBatchId: jobId,
  });

  await completeMarketingCampaignSend(campaignId, result.sent, result.failed);
  await emitSmsBulkActivity({
    jobId,
    groupId,
    sentBy,
    message,
    recipients: phones.length,
    sent: result.sent,
    failed: result.failed,
    campaignId,
    kind: 'marketing',
  });

  return {
    message: `Marketing campaign SMS dispatched (${result.sent} sent, ${result.failed} failed)`,
    ...flattenResult(result),
  };
}

async function handleSmsProcessSchedules(): Promise<HandlerResult> {
  const { processDueSmsSchedules, processDueScheduledCampaigns } = await import('@/lib/services/sms-scheduler.service');
  const schedules = await processDueSmsSchedules();
  const campaigns = await processDueScheduledCampaigns();
  return {
    message: `SMS schedules processed (${schedules.processed} schedules, ${campaigns.processed} campaigns)`,
    schedules: schedules.processed,
    schedulesSkipped: schedules.skipped,
    campaigns: campaigns.processed,
  };
}

async function handleSmsPollDlr(): Promise<HandlerResult> {
  const { smsService } = await import('@/lib/services/sms.service');
  const result = await smsService.pollPendingDlrs();
  // Retired messages are named rather than left silent: "we stopped asking"
  // is a real event in the delivery record, and a count that quietly stops
  // growing looks identical to one that was never growing
  // (SMS-REAUDIT-2026-09-02 F5).
  const retired = result.abandoned > 0 ? `, ${result.abandoned} retired as never-reportable` : '';
  return {
    message: `DLR poll (${result.delivered} delivered, ${result.failed} failed, ${result.pending} pending of ${result.checked}${retired})`,
    ...flattenResult(result),
  };
}

/**
 * Warn officers that SMS credits have run out or fallen below their threshold.
 *
 * Delivered by in-app notification and email ONLY — never by SMS. A payer is
 * alerted precisely when it cannot afford to send an SMS, so routing this
 * through notifyMember would make the warning unsendable exactly when it is
 * needed. Please do not "unify" this into the messaging pipeline.
 */
async function handleSmsLowBalanceAlert(payload: Record<string, unknown>): Promise<HandlerResult> {
  const { withAdminDb } = await import('@/lib/db');
  const { queueEmail } = await import('@/lib/services/email.service');

  const payerType = String(payload.payerType ?? 'group');
  const groupId = payload.groupId ? String(payload.groupId) : null;
  const orgId = payload.organizationId ? String(payload.organizationId) : null;

  const title = 'SMS credits exhausted';
  const body =
    'Your group has run out of SMS credits, so automated reminders and notifications are not being sent. Top up to resume messaging.';

  let recipients = 0;

  if (payerType === 'group' && groupId) {
    // In-app rows for every active officer who can act on it.
    recipients = await withAdminDb((db) =>
      db
        .query(
          `INSERT INTO notifications (group_id, member_id, type, title, body, reference_type)
         SELECT gm.group_id, gm.member_id, 'in_app', $2, $3, 'sms_low_balance'
         FROM group_members gm
         WHERE gm.group_id = $1 AND gm.is_active
           AND gm.role IN ('chairperson','treasurer')`,
          [groupId, title, body],
        )
        .then((r) => r.rowCount ?? 0),
    );

    const { rows } = await withAdminDb((db) =>
      db.query<{ email: string }>(
        `SELECT m.email
         FROM group_members gm JOIN members m ON m.id = gm.member_id
         WHERE gm.group_id = $1 AND gm.is_active
           AND gm.role IN ('chairperson','treasurer') AND m.email IS NOT NULL
         LIMIT 5`,
        [groupId],
      ),
    );
    for (const r of rows) {
      await queueEmail({
        to: r.email,
        templateKey: 'sms_low_balance',
        vars: { title, body },
        groupId,
        referenceType: 'sms_low_balance',
      }).catch(() => {
        /* best-effort */
      });
    }
  } else if (payerType === 'organization' && orgId) {
    const { rows } = await withAdminDb((db) =>
      db.query<{ email: string }>(
        `SELECT m.email
         FROM organization_members om JOIN members m ON m.id = om.member_id
         WHERE om.organization_id = $1 AND om.status = 'active'
           AND om.org_role = 'lead' AND m.email IS NOT NULL
         LIMIT 5`,
        [orgId],
      ),
    );
    for (const r of rows) {
      await queueEmail({
        to: r.email,
        templateKey: 'sms_low_balance',
        vars: { title, body },
        referenceType: 'sms_low_balance',
      }).catch(() => {
        /* best-effort */
      });
      recipients++;
    }
  }

  return { message: `Low-balance alert raised (${recipients} recipient(s))`, recipients };
}

/**
 * Hourly provider-health sample (SMS-AUDIT-v3 T3-4). The service decides
 * whether anything is wrong and whether anyone has already been told; this
 * handler only turns that into a run-record line an operator can read in the
 * job history without opening the database.
 */
async function handleSmsProviderHealth(): Promise<HandlerResult> {
  const { sampleProviderHealth } = await import('@/lib/services/sms-health.service');
  const s = await sampleProviderHealth();

  const message =
    s.state === null
      ? `SMS provider health: only ${s.total} message(s) in the window — no verdict`
      : s.state === 'degraded'
        ? `SMS provider DEGRADED: ${s.failed}/${s.total} failed${s.alerted ? ' — staff alerted' : ' — alert already active'}`
        : s.recovered
          ? `SMS provider recovered: ${s.failed}/${s.total} failed`
          : `SMS provider healthy: ${s.failed}/${s.total} failed`;

  return {
    message,
    provider: s.provider,
    total: s.total,
    failed: s.failed,
    failureRate: Number(s.failureRate.toFixed(4)),
    state: s.state,
    alerted: s.alerted,
  };
}

/**
 * Recover SMS credit reservations orphaned by a crash.
 *
 * notifyMember runs as a series of independent autocommit statements with no
 * enclosing transaction, so a process death between the provider call and the
 * settle write leaves an earmark stranded. A `finally` cannot cover that case;
 * this sweeper is the backstop.
 *
 * The release/consume split is the whole point and must not be simplified into
 * "release everything stale": a row the provider already accepted has already
 * cost real money, so releasing it would hand out free SMS every time a settle
 * write fails. Only rows the provider never confirmed are returned.
 */
async function handleSmsReleaseStaleReservations(): Promise<HandlerResult> {
  const { withAdminDb } = await import('@/lib/db');
  const { settleReservation } = await import('@/lib/services/messaging-billing');

  const { rows } = await withAdminDb((db) =>
    db.query<{ id: string; provider_msg_id: string | null; status: string }>(
      `SELECT id, provider_msg_id, status
       FROM sms_usage_logs
       WHERE billing_state = 'reserved'
         AND reserved_at < NOW() - INTERVAL '15 minutes'
       ORDER BY reserved_at ASC
       LIMIT 500`,
    ),
  );

  const consumeIds = rows
    .filter((r) => r.provider_msg_id !== null || r.status === 'sent' || r.status === 'delivered')
    .map((r) => r.id);
  // Set, not Array.includes: at the 500-row limit above that comparison was
  // 250k scans, and this is the path that runs precisely when something has
  // already gone wrong.
  const consumeSet = new Set(consumeIds);
  const releaseIds = rows.filter((r) => !consumeSet.has(r.id)).map((r) => r.id);

  await settleReservation(consumeIds, 'consume');
  await settleReservation(releaseIds, 'release');

  const drifted = await reportReservationDrift();

  return {
    message: `Stale reservations settled (${consumeIds.length} consumed, ${releaseIds.length} released)`,
    consumed: consumeIds.length,
    released: releaseIds.length,
    drifted,
  };
}

/**
 * REPORT ONLY — detect earmarks with no ticket row behind them.
 *
 * The sweep above can only settle reservations that HAVE an sms_usage_logs
 * row. An earmark taken without one is invisible to it (SMS-AUDIT-v3 G19),
 * and invisible to vw_sms_credit_reconciliation too, which does not look at
 * reserved_sms_credits at all. The known path that produced them is now
 * compensated at source, but this is the check that would have found them —
 * and would find any future path that does the same.
 *
 * Deliberately does NOT mutate balances. Clamping an aggregate down is a
 * money-moving action, and it must not be taken on the strength of a
 * point-in-time comparison until the real numbers have been observed.
 *
 * Accounts touched in the last 2 minutes are skipped: reserve_sms_credits
 * stamps updated_at, and there is a genuine sub-second window between the
 * aggregate update and the ticket insert on the notify path (they are not in
 * one transaction there), which would otherwise read as drift.
 */
async function reportReservationDrift(): Promise<number> {
  const { withAdminDb } = await import('@/lib/db');
  const { logger } = await import('@/lib/logger');

  const { rows } = await withAdminDb((db) =>
    db.query<{ group_id: string; aggregate: string; ticketed: string }>(
      `SELECT ba.group_id,
              ba.reserved_sms_credits AS aggregate,
              COALESCE(t.ticketed, 0)  AS ticketed
         FROM billing_accounts ba
         LEFT JOIN (
           SELECT group_id, SUM(credits_reserved) AS ticketed
             FROM sms_usage_logs
            WHERE billing_state = 'reserved'
            GROUP BY group_id
         ) t ON t.group_id = ba.group_id
        WHERE ba.reserved_sms_credits <> COALESCE(t.ticketed, 0)
          AND ba.updated_at < NOW() - INTERVAL '2 minutes'`,
    ),
  );

  for (const r of rows) {
    logger.warn('[sms] reservation drift: earmark does not match its ticket rows', {
      groupId: r.group_id,
      aggregate: r.aggregate,
      ticketed: r.ticketed,
    });
  }
  return rows.length;
}

/**
 * Redact SMS bodies past the retention window. Keeps the row — it is the
 * billing and audit record — and clears only the content.
 */
async function handleSmsMessageRetention(): Promise<HandlerResult> {
  const { redactExpiredMessageBodies } = await import('@/lib/services/messaging-billing');
  const r = await redactExpiredMessageBodies();
  return { message: `SMS retention: ${r.redacted} message body/bodies redacted`, ...r };
}

/**
 * Daily SMS money-trail check. Reports only — see reconcileSmsCredits for why
 * repairing automatically would be the wrong call.
 */
async function handleSmsCreditReconciliation(): Promise<HandlerResult> {
  const { reconcileSmsCredits } = await import('@/lib/services/messaging-billing');
  const r = await reconcileSmsCredits();

  // A repaired campaign is not drift that survived the run, so it must not
  // read as an outstanding problem (SMS-REAUDIT-2026-09-02 F4). It is still
  // named, because self-healing that happens silently is indistinguishable
  // from nothing having gone wrong — and the whole point of this job is that
  // somebody can tell the difference.
  const outstandingCampaigns = r.driftedCampaigns - r.repairedCampaigns;
  const clean = r.driftedPayers === 0 && outstandingCampaigns === 0;

  const repaired =
    r.repairedCampaigns > 0 ? ` — recomputed ${r.repairedCampaigns} campaign counter(s) from the message log` : '';

  // Whether staff were emailed is part of the run record on purpose (F2):
  // "DRIFT — investigate" printed for six days while reaching nobody is
  // exactly the failure that closed, and "reported" versus "suppressed as a
  // repeat" is the thing an operator reading the history needs to tell apart.
  const message = clean
    ? `SMS reconciliation: clean (${r.payersChecked} payers, ${r.campaignsChecked} campaigns)${repaired}`
    : `SMS reconciliation: DRIFT — ${r.driftedPayers}/${r.payersChecked} payers, ` +
      `${outstandingCampaigns}/${r.campaignsChecked} campaigns need a human${repaired} — ` +
      (r.alerted ? 'staff emailed' : 'already reported, staff not re-emailed');

  return { message, ...r };
}

/**
 * Zero the bundled SMS allowance for groups whose billing anniversary has
 * arrived. Phase 2b (docs/messaging/UNIFIED_MESSAGING_ARCHITECTURE.md), moved
 * off the 1st-of-month sweep onto per-group anniversaries by migration 151 —
 * hence DAILY, not monthly. The handler name is kept so the job_queue type
 * and its dedup history stay continuous.
 */
async function handleSmsAllowanceMonthlyReset(): Promise<HandlerResult> {
  const { resetDueSmsAllowances } = await import('@/lib/services/messaging-billing');
  const result = await resetDueSmsAllowances();
  return { message: `SMS allowance reset for ${result.groupsReset} group(s)`, ...result };
}

/**
 * Organization-side sibling — grants rather than zeroes, since organizations
 * don't have the group side's separate used/included counter (see migration
 * 152's rationale). Same anniversary-anchored idempotency shape.
 */
async function handleOrganizationSmsAllowanceGrant(): Promise<HandlerResult> {
  const { grantDueOrganizationSmsAllowances } = await import('@/lib/services/organization-plan.service');
  const result = await grantDueOrganizationSmsAllowances();
  return { message: `SMS allowance granted for ${result.organizationsGranted} organization(s)`, ...result };
}

/**
 * Render + upload one organization_report_exports row (Phase 5 gap analysis
 * item 1 — async report export). `isFinalAttempt` tells the service whether
 * to record a terminal 'failed' status on this exception, or leave the row
 * for job_queue's own retry to pick up again a few minutes later — see
 * processReportExport's own doc comment for why that distinction matters to
 * a coordinator polling the status route.
 */
async function handleOrganizationReportExport(job: Job): Promise<HandlerResult> {
  const exportId = job.payload.exportId ? String(job.payload.exportId) : '';
  if (!exportId) return { message: 'Report export skipped: no exportId' };

  const { processReportExport } = await import('@/lib/services/report-export.service');
  const isFinalAttempt = job.attempts + 1 >= job.max_attempts;
  const message = await processReportExport(exportId, { isFinalAttempt });
  return { message, exportId };
}

/**
 * Report-schedule sweep — the SAME idiom as handleSmsProcessSchedules: a
 * payload-free, constantly-keyed 5-minute tick (see lib/jobs/index.ts) that
 * finds due report_schedules rows and enqueues one organization_report_export
 * job per row. Deliberately NOT a second pg_cron entry — this codebase's
 * entire pg_cron footprint is the single 5-minute /api/cron tick; every
 * other recurring behaviour is a job type dispatched from that one tick, and
 * this follows the same shape rather than forking a new scheduling path.
 */
async function handleOrganizationReportSchedulesProcess(): Promise<HandlerResult> {
  const { processDueReportSchedules } = await import('@/lib/services/report-export.service');
  const result = await processDueReportSchedules();
  return { message: `Report schedules processed (${result.processed} due)`, ...result };
}

/**
 * Dispatch one trigger-rule execution that was deferred (delay_seconds > 0) or
 * re-queued after a transient failure. dispatchExecution() is a no-op once the
 * execution row leaves 'pending', so a duplicated job cannot double-send.
 */
async function handleSmsTriggerFire(payload: Record<string, unknown>): Promise<HandlerResult> {
  const executionId = payload.executionId ? String(payload.executionId) : '';
  if (!executionId) return { message: 'SMS trigger fire skipped: no executionId' };

  const { dispatchExecution } = await import('@/lib/sms/trigger-engine');
  await dispatchExecution(executionId);
  return { message: `SMS trigger execution ${executionId} dispatched`, executionId };
}

// ── Helpers ───────────────────────────────────────────────────

/**
 * Safely flatten a handler return value into a plain object.
 * Handles undefined, null, Error objects, and plain records.
 */
function flattenResult(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  if (value instanceof Error) return { error: value.message };
  if (typeof value === 'object') return value as Record<string, unknown>;
  return { result: value };
}

async function handleAdminAlertDeliver(payload: Record<string, unknown>): Promise<HandlerResult> {
  const { deliverNotification } = await import('@/lib/notifications/notification-queue');
  const deliveryId = String(payload.deliveryId ?? '');
  if (!deliveryId) throw new Error('admin_alert_deliver: missing deliveryId');
  // Throws on a retryable failure so the queue applies its exponential backoff.
  const outcome = await deliverNotification(deliveryId, { throwOnRetry: true });
  return { message: `Admin alert delivery ${outcome}`, outcome };
}

async function handleAdminAlertDigest(): Promise<HandlerResult> {
  const { runAdminDigest } = await import('@/lib/notifications/digest');
  const r = await runAdminDigest();
  return { message: r.sent ? `Digest sent (${r.events} events)` : 'No digest due', ...r };
}

async function handleSystemHealthCheck(job: Job): Promise<HandlerResult> {
  const { runSystemHealthCheck } = await import('@/lib/notifications/system-health');
  const r = await runSystemHealthCheck();
  const triage = classifyHealthTriage(r.observations);
  const receipt = await recordHealthTriage(job, r.observations);
  const summary = r.failing.length
    ? `Failing: ${r.failing.join(', ')}`
    : triage.unknown.length
      ? 'Health checks incomplete'
      : 'All checks healthy';
  const unknown = triage.unknown.length ? `; unknown: ${triage.unknown.join(', ')}` : '';
  const shadow = receipt.outcome === 'disabled' ? '' : `; shadow triage: ${receipt.outcome}`;
  return { message: summary + unknown + shadow, ...r, triage: receipt };
}
