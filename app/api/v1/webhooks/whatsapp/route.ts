import { isWhatsAppOptOut } from '@/lib/communications/opt-out';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { after, NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { pool } from '@/lib/db';
import { env } from '@/lib/env';
import { logger } from '@/lib/logger';
import { safeNormalizePhone } from '@/lib/utils/phone';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_WEBHOOK_BYTES = 3_000_000;

const statusEvent = z.object({
  id: z.string().min(1).max(120),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().regex(/^\d{1,10}$/),
  recipient_id: z.string().regex(/^\d{1,15}$/),
  biz_opaque_callback_data: z.string().optional(),
  pricing: z
    .object({ type: z.string().optional(), category: z.string().optional(), billable: z.boolean().optional() })
    .optional(),
  errors: z.array(z.object({ code: z.number().int().optional() })).optional(),
});

const webhookEnvelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })),
    }),
  ),
});

const messageChange = z.object({
  messaging_product: z.literal('whatsapp'),
  metadata: z.object({ phone_number_id: z.string() }),
  messages: z.array(z.unknown()).default([]),
  statuses: z.array(z.unknown()).default([]),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  const params = req.nextUrl.searchParams;
  const token = params.get('hub.verify_token');
  const challenge = params.get('hub.challenge');
  const expected = env.WHATSAPP_VERIFY_TOKEN;
  if (!expected) return new NextResponse('Not configured', { status: 503 });

  if (
    params.get('hub.mode') === 'subscribe' &&
    token &&
    challenge &&
    timingSafeEqual(createHash('sha256').update(token).digest(), createHash('sha256').update(expected).digest())
  ) {
    return new NextResponse(challenge, { headers: { 'content-type': 'text/plain' } });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const { WHATSAPP_APP_SECRET: secret, WHATSAPP_BUSINESS_ID: businessId, WHATSAPP_PHONE_ID: phoneId } = env;
  if (!secret || !businessId || !phoneId) {
    return new NextResponse('Not configured', { status: 503 });
  }

  const signature = req.headers.get('x-hub-signature-256');
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return new NextResponse('Invalid signature', { status: 401 });
  }
  const raw = await readWebhookBody(req);
  if (!raw) return new NextResponse('Payload too large', { status: 413 });

  const expected = createHmac('sha256', secret).update(raw).digest();
  if (!timingSafeEqual(Buffer.from(signature.slice(7), 'hex'), expected)) {
    return new NextResponse('Invalid signature', { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }
  const envelope = webhookEnvelope.safeParse(body);
  if (!envelope.success) return new NextResponse('Invalid webhook payload', { status: 400 });

  const batches: z.infer<typeof messageChange>[] = [];
  let statuses = 0;
  let approvals = 0;
  for (const entry of envelope.data.entry) {
    if (entry.id !== businessId) continue;
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const messages = messageChange.safeParse(change.value);
      if (!messages.success || messages.data.metadata.phone_number_id !== phoneId) continue;

      batches.push(messages.data);
    }
  }

  // Attempt every opt-out before unrelated adapters can interrupt this delivery.
  // A failed consumer must not block the other one. Meta retries the whole batch.
  let retry = false;
  for (const batch of batches) {
    const remaining: unknown[] = [];
    for (const message of batch.messages) {
      if (!isWhatsAppOptOut(message)) {
        remaining.push(message);
        continue;
      }
      if (process.env.WHATSAPP_INBOUND_ENABLED === 'true') {
        try {
          const { inbound } = await import('@/lib/communications/settlement');
          await inbound(message, phoneId);
        } catch {
          retry = true;
        }
      }
      if (process.env.WHATSAPP_LIFECYCLE_ENABLED === 'true') {
        try {
          const { stopLifecycle } = await import('@/lib/services/enterprise-whatsapp');
          await stopLifecycle(message);
        } catch {
          retry = true;
        }
      }
    }
    batch.messages = remaining;
  }
  if (retry) return new NextResponse('Try again later', { status: 503 });

  for (const batch of batches) {
    if (process.env.PLATFORM_CLICKUP_ENABLED === 'true' && process.env.CLICKUP_SUPPORT === 'true') {
      const { queueSupport } = await import('@/lib/services/platform-clickup');
      try {
        for (const message of batch.messages) {
          if (!z.object({ text: z.object({ body: z.string().regex(/^\s*APPROVE KY-/i) }) }).safeParse(message).success)
            await queueSupport(message);
        }
      } catch {
        return new NextResponse('Try again later', { status: 503 });
      }
    }
    if (process.env.WHATSAPP_INBOUND_ENABLED === 'true') {
      const { inbound } = await import('@/lib/communications/settlement');
      try {
        for (const message of batch.messages) {
          await inbound(message, phoneId);
          if (process.env.WHATSAPP_PAYMENTS_ENABLED === 'true') {
            const { consumeWhatsAppPayment } = await import('@/lib/services/whatsapp-payment-approvals.service');
            if (await consumeWhatsAppPayment(message)) approvals++;
          }
        }
      } catch {
        logger.error('[whatsapp.webhook] inbound persistence failed');
        return new NextResponse('Try again later', { status: 503 });
      }
    }
    for (const event of batch.statuses) {
      const parsed = statusEvent.safeParse(event);
      if (!parsed.success) continue;
      try {
        if (process.env.WHATSAPP_LIFECYCLE_ENABLED === 'true') {
          const { lifecycleStatus } = await import('@/lib/services/enterprise-whatsapp');
          if (await lifecycleStatus(parsed.data)) {
            statuses++;
            continue;
          }
        }
        if (process.env.COMMUNICATION_WALLET_ENABLED === 'true') {
          const { recordStatus } = await import('@/lib/communications/settlement');
          await recordStatus(parsed.data, businessId, phoneId);
        }
        statuses += await applyStatusUpdate(parsed.data);
      } catch {
        logger.error('[whatsapp.webhook] delivery status persistence failed');
        return new NextResponse('Try again later', { status: 503 });
      }
    }
  }

  if (approvals)
    after(async () => {
      const { sweepWhatsAppPayments } = await import('@/lib/services/whatsapp-payment-worker.service');
      await sweepWhatsAppPayments();
    });
  return NextResponse.json({ received: true, statuses, messages: approvals, errors: 0 });
}

async function readWebhookBody(req: NextRequest): Promise<Buffer | null> {
  if (!req.body) return Buffer.alloc(0);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > MAX_WEBHOOK_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

async function applyStatusUpdate(event: z.infer<typeof statusEvent>): Promise<number> {
  const recipient = safeNormalizePhone(event.recipient_id);
  if (!recipient) return 0;

  // A repeated delivery sets the same state. Ambiguous historical IDs are
  // ignored. A late 'sent' or 'failed' cannot undo proof of delivery.
  const result = await pool.query(
    `WITH match AS (
       SELECT id, count(*) OVER () AS matches
         FROM whatsapp_messages
        WHERE direction = 'outbound' AND wa_message_id = $1
     )
     UPDATE whatsapp_messages AS message
        SET status = $3::whatsapp_message_status,
            sent_at = CASE WHEN $3 = 'sent' THEN COALESCE(sent_at, to_timestamp($4)) ELSE sent_at END,
            delivered_at = CASE WHEN $3 IN ('delivered', 'read')
                           THEN COALESCE(delivered_at, to_timestamp($4)) ELSE delivered_at END,
            read_at = CASE WHEN $3 = 'read' THEN COALESCE(read_at, to_timestamp($4)) ELSE read_at END,
            failed_at = CASE WHEN $3 = 'failed' THEN COALESCE(failed_at, to_timestamp($4)) ELSE failed_at END,
            error_code = CASE WHEN $3 = 'failed' THEN COALESCE(error_code, $5) ELSE NULL END,
            error_message = CASE WHEN $3 = 'failed' THEN error_message ELSE NULL END
       FROM match
      WHERE message.id = match.id AND match.matches = 1
        AND message.to_phone IN ($2::text, '+' || $2::text, '0' || substr($2::text, 4), substr($2::text, 4))
        AND CASE $3
          WHEN 'sent' THEN message.status IN ('pending', 'sent')
          WHEN 'failed' THEN message.status IN ('pending', 'sent', 'failed')
          WHEN 'delivered' THEN message.status IN ('pending', 'sent', 'failed', 'delivered')
          WHEN 'read' THEN message.status IN ('pending', 'sent', 'failed', 'delivered', 'read')
          ELSE false END`,
    [event.id, recipient, event.status, Number(event.timestamp), event.errors?.[0]?.code?.toString() ?? null],
  );
  return result.rowCount ?? 0;
}
