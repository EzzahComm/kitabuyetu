import { hasCurrentKitabuPlan } from '@/lib/billing/subscription-window';
import { withAdminDb } from '@/lib/db';
import { operationsProofs } from './payment-operations.service';
import { logger } from '@/lib/logger';
import { whatsAppPaymentsReady } from './whatsapp-payment-approvals.service';

// No webhook input can choose a payment, recipient or callback URL. Only
// committed approvals enter this queue. Existing dispatchers claim once.
async function releaseAuthorized(environment: string) {
  const { rows } = await withAdminDb((db) =>
    db.query<{ subject_id: string; kind: string }>(
      `SELECT q.subject_id,q.kind FROM private.wa_payment_requests q
     JOIN private.wa_payment_groups b ON b.group_id=q.group_id AND b.environment=q.environment AND b.enabled
     JOIN groups g ON g.id=q.group_id AND g.is_active AND g.suspended_at IS NULL
     LEFT JOIN disbursement_requests d ON q.source_table='disbursement_requests' AND d.id=q.subject_id
     LEFT JOIN vendor_payments v ON q.source_table='vendor_payments' AND v.id=q.subject_id
     LEFT JOIN settlement_requests s ON q.source_table='settlement_requests' AND s.id=q.subject_id
     LEFT JOIN group_bank_accounts ba ON ba.id=s.bank_account_id AND ba.group_id=q.group_id
     WHERE q.authorized_at IS NOT NULL AND q.environment=$1 AND ${hasCurrentKitabuPlan('q.group_id')}
       AND (q.kind<>'settlement' OR (ba.status='active' AND ba.shortcode=q.destination AND ba.account_number=q.account_ref))
       AND (q.kind<>'topup' OR (b.topup_shortcode=q.destination AND b.topup_reference=q.account_ref AND b.topup_asset_code=v.expense_account_code))
       AND ((q.kind IN ('loan','disbursement') AND d.status='approved') OR (q.kind IN ('vendor','topup') AND v.status='approved') OR (q.kind='settlement' AND s.status='approved'))
     ORDER BY q.authorized_at LIMIT 5`,
      [environment],
    ),
  );
  for (const row of rows) {
    try {
      if (row.kind === 'settlement') {
        const { dispatchSettlement } = await import('./settlements.service');
        await dispatchSettlement(row.subject_id);
      } else if (row.kind === 'vendor' || row.kind === 'topup') {
        const { dispatchVendorPayment } = await import('./vendor-payments.service');
        await dispatchVendorPayment(row.subject_id);
      } else {
        const { dispatchDisbursement } = await import('./disbursements.service');
        await dispatchDisbursement(row.subject_id);
      }
    } catch {
      logger.error('[whatsapp-payment] review blocked dispatch', { paymentId: row.subject_id });
    }
  }
}

// Only non-personal operations metadata leaves Kitabu Yetu. A webhook error
// never rolls back an approval or re-runs a payment. Ambiguous deliveries
// remain claimed for review instead of duplicating tasks and alerts.
export async function relayWhatsAppEvents(environment: string) {
  const url = process.env.WHATSAPP_PAYMENTS_ZAPIER_HOOK;
  if (
    (process.env.WHATSAPP_PAYMENTS_OPERATIONS_KEY?.length ?? 0) < 32 ||
    process.env.PLATFORM_CLICKUP_ENABLED !== 'true' ||
    process.env.PLATFORM_SLACK_ENABLED !== 'true' ||
    !process.env.CLICKUP_FINANCE_LIST ||
    !process.env.KY_SLACK_FINANCE_CHANNEL
  )
    return;
  if (!url || !/^https:\/\/hooks\.zapier\.com\/hooks\/catch\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/.test(url)) return;
  const { rows } = await withAdminDb((db) =>
    db.query(
      `WITH batch AS (
      SELECT e.id FROM private.wa_payment_events e JOIN private.wa_payment_requests r ON r.id=e.request_id
      JOIN private.wa_payment_groups b ON b.group_id=r.group_id AND b.enabled AND b.environment=r.environment
      WHERE e.claimed_at IS NULL AND r.environment=$1
        AND (e.stage<>'requested' OR (r.closed_at IS NULL AND r.authorized_at IS NULL))
      ORDER BY e.created_at LIMIT 8 FOR UPDATE OF e SKIP LOCKED
    )
    UPDATE private.wa_payment_events e SET claimed_at=now()
      FROM batch,private.wa_payment_requests r WHERE e.id=batch.id AND r.id=e.request_id
      RETURNING e.id AS event_id,r.reference,r.kind,r.rail,e.stage,r.environment`,
      [environment],
    ),
  );
  await Promise.all(
    rows.map(async (event) => {
      try {
        const proofs = operationsProofs(event.event_id, environment);
        if (!proofs) return;
        const response = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(4000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'kitabu_yetu_payments_v1', ...event, ...proofs }),
        });
        if (!response.ok) throw new Error('Delivery failed');
        await withAdminDb((db) =>
          db.query('UPDATE private.wa_payment_events SET delivered_at=now() WHERE id=$1', [event.event_id]),
        );
      } catch {
        logger.warn('[whatsapp-payment] review Zapier delivery', { eventId: event.event_id });
      }
    }),
  );
}

export async function sweepWhatsAppPayments() {
  const environment = process.env.MPESA_ENV ?? '';
  if (!whatsAppPaymentsReady(environment)) return;
  await Promise.all([
    releaseAuthorized(environment).catch(() => logger.error('[whatsapp-payment] dispatch worker interrupted')),
    relayWhatsAppEvents(environment).catch(() => logger.error('[whatsapp-payment] event worker interrupted')),
  ]);
}
