import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { whatsAppPaymentsReady } from './whatsapp-payment-approvals.service';

const input = z
  .object({
    event_id: z.string().uuid(),
    destination: z.enum(['clickup', 'slack']),
    expires: z.string().regex(/^\d{10}$/),
    proof: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

const key = () => process.env.WHATSAPP_PAYMENTS_OPERATIONS_KEY;
function sign(secret: string, id: string, environment: string, destination: string, expires: string) {
  return createHmac('sha256', secret)
    .update(['ky-ops-v1', id, environment, destination, expires].join('|'))
    .digest('hex');
}

// Two short-lived capabilities, each good only for its own delivery. Neither
// can be used as an officer challenge or as a Daraja callback credential.
export function operationsProofs(id: string, environment: string) {
  const secret = key();
  if (!secret || secret.length < 32) return null;
  const expires = String(Math.floor(Date.now() / 1000) + 900);
  return {
    expires,
    slack_proof: sign(secret, id, environment, 'slack', expires),
    clickup_proof: sign(secret, id, environment, 'clickup', expires),
  };
}

export async function deliverPaymentFollowUp(raw: unknown) {
  const parsed = input.safeParse(raw);
  const secret = key();
  const environment = process.env.MPESA_ENV ?? '';
  if (!secret || secret.length < 32 || !parsed.success || !whatsAppPaymentsReady(environment)) return false;
  const { event_id: id, destination, expires, proof } = parsed.data;
  if (
    Number(expires) <= Date.now() / 1000 ||
    !timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(sign(secret, id, environment, destination, expires), 'hex'))
  )
    return false;

  // Never take payment details, routing, text or status from Zapier.
  const {
    rows: [event],
  } = await withAdminDb((db) =>
    db.query<{ reference: string; stage: string; kind: string; rail: string }>(
      `
    SELECT r.reference,e.stage,r.kind,r.rail FROM private.wa_payment_events e
      JOIN private.wa_payment_requests r ON e.request_id=r.id
      JOIN private.wa_payment_groups b ON b.group_id=r.group_id AND b.enabled AND b.environment=r.environment
     WHERE e.id=$1 AND r.environment=$2 AND e.claimed_at IS NOT NULL
       AND (e.stage='cancelled' OR (e.stage='authorized' AND NOT EXISTS (
          SELECT 1 FROM private.wa_payment_events n WHERE n.request_id=r.id AND n.stage='cancelled'
       )) OR (e.stage='requested' AND r.authorized_at IS NULL AND r.closed_at IS NULL))`,
      [id, environment],
    ),
  );
  if (!event) return true; // Ignore a stale notification after a later decision.
  const label = `[${environment}] ${event.reference} · ${event.kind} ${event.rail} · ${event.stage}`;
  const details =
    event.stage === 'requested'
      ? 'Chairperson and treasurer confirmation pending. Review in Kitabu Yetu.'
      : event.stage === 'authorized'
        ? 'Both officers confirmed. Check remaining approvals and provider status in Kitabu Yetu.'
        : 'Request closed. Verify the cancellation in Kitabu Yetu.';
  if (destination === 'clickup') {
    const { paymentOperationsTask } = await import('./platform-clickup');
    await paymentOperationsTask(event.reference, label, details);
  } else {
    const { paymentOperationsAlert } = await import('./platform-slack');
    await paymentOperationsAlert(id, label + ' — ' + details);
  }
  return true;
}
