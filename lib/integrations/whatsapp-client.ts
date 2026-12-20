/**
 * Thin fetch wrapper around the Meta WhatsApp Cloud API.
 *
 * Spec: https://developers.facebook.com/docs/whatsapp/cloud-api
 *
 * Falls back to `dry_run` mode if the env vars aren't configured. This keeps
 * local dev painless and gives ops a way to disable outbound sends without
 * breaking the API surface.
 *
 * Part 1 supports only text messages. Template messages, media, interactive
 * buttons, and inbound webhook handling are E10.2.
 */

import { env } from '@/lib/env';

export interface SendTextOptions {
  to: string; // E.164, e.g. "+254712345678"
  body: string; // Plain text (4096 char max per Meta spec)
}

export type SendTextResult =
  | { status: 'sent'; waMessageId: string }
  | { status: 'failed'; errorCode: string; errorMessage: string }
  | { status: 'dry_run'; reason: string };

interface MetaSendResponse {
  messaging_product?: string;
  contacts?: { input: string; wa_id: string }[];
  messages?: { id: string; message_status?: string }[];
}

interface MetaErrorResponse {
  error?: {
    message?: string;
    type?: string;
    code?: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

const MAX_TEXT_LENGTH = 4096;

export function isWhatsAppConfigured(): boolean {
  return (
    env.WHATSAPP_LIVE_SENDS === 'true' &&
    Boolean(
      env.WHATSAPP_PHONE_ID &&
      env.WHATSAPP_BUSINESS_ID &&
      env.WHATSAPP_ACCESS_TOKEN &&
      env.WHATSAPP_GRAPH_VERSION &&
      env.WHATSAPP_APP_SECRET &&
      env.WHATSAPP_VERIFY_TOKEN,
    )
  );
}

export async function sendText(opts: SendTextOptions): Promise<SendTextResult> {
  if (!opts.body || opts.body.trim().length === 0) {
    return { status: 'failed', errorCode: 'EMPTY_BODY', errorMessage: 'Message body is empty' };
  }
  if (opts.body.length > MAX_TEXT_LENGTH) {
    return {
      status: 'failed',
      errorCode: 'BODY_TOO_LONG',
      errorMessage: `Message exceeds ${MAX_TEXT_LENGTH} char limit`,
    };
  }
  return { status: 'dry_run', reason: 'Use an approved, reserved template for live messaging.' };
}
export interface TemplateRequest {
  to: string;
  intent: string;
  name: string;
  language: string;
  parameters: string[];
}
export async function sendApprovedTemplate(
  input: TemplateRequest,
): Promise<{ status: 'accepted'; id: string } | { status: 'rejected' | 'unknown'; rateLimited?: boolean }> {
  if (!isWhatsAppConfigured() || process.env.WHATSAPP_TEMPLATE_SENDS_ENABLED !== 'true') return { status: 'rejected' };
  try {
    const res = await fetch(
      `https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${env.WHATSAPP_PHONE_ID}/messages`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
        headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: input.to,
          type: 'template',
          biz_opaque_callback_data: input.intent,
          template: {
            name: input.name,
            language: { code: input.language },
            components: input.parameters.length
              ? [{ type: 'body', parameters: input.parameters.map((text) => ({ type: 'text', text })) }]
              : [],
          },
        }),
      },
    );
    if (res.status === 429 && input.intent.startsWith('ky:')) return { status: 'rejected', rateLimited: true };
    const json = (await res.json()) as MetaSendResponse & MetaErrorResponse;
    const id = json.messages?.[0]?.id;
    if (res.ok && id && !json.error) return { status: 'accepted', id };
    if ([400, 401, 403, 404].includes(res.status) && json.error?.code) return { status: 'rejected' };
  } catch {
    /* A transport error cannot establish non-acceptance. */
  }
  return { status: 'unknown' };
}
