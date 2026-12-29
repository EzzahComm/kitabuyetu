import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { redis } from '@/lib/redis';
import { queryAccountBalance } from './daraja.service';
import { idField, readFloat, resultSchema } from './member-payout-daraja-results';

const lifetime = 120;
function configuration() {
  const environment = process.env.MPESA_ENV;
  const shortcode = process.env.MPESA_B2C_SHORTCODE?.trim();
  const base = process.env.MPESA_CALLBACK_BASE_URL?.replace(/\/$/, '');
  const secret = process.env.MPESA_CALLBACK_TOKEN;
  if (
    (environment !== 'production' && environment !== 'sandbox') ||
    (environment === 'production') !== (process.env.VERCEL_ENV === 'production') ||
    !shortcode ||
    !/^\d{5,10}$/.test(shortcode) ||
    !base ||
    !base.startsWith('https://') ||
    new URL(base).origin !== base ||
    !secret ||
    !redis
  )
    throw new Error('Balance inquiry unavailable');
  const prefix = `admin-float:${environment}:${shortcode}`;
  return {
    environment,
    shortcode,
    base,
    prefix,
    sign: (id: string, kind: string) => createHmac('sha256', secret).update(`${prefix}:${id}:${kind}`).digest('hex'),
  } as const;
}

type Inquiry = { id: string; requestedAt: number; conversation: string; originator: string };
type Answer = { state: 'failed' | 'timeout' } | { state: 'confirmed'; utility: number; charges: number | null };

// Separate keys let a fast callback arrive before the synchronous acknowledgement.
// Only a response matching BOTH identifiers returned by Daraja can be read.
function answerKey(prefix: string, q: Omit<Inquiry, 'requestedAt'>) {
  return prefix + ':answer:' + JSON.stringify([q.id, q.conversation, q.originator]);
}

export async function requestFloat() {
  const { environment, shortcode, base, prefix, sign } = configuration();
  if (!(await redis.set(prefix + ':lock', 1, { nx: true, ex: 30 }))) return false;
  const id = randomUUID();
  const requestedAt = Date.now();
  const callback = (kind: string) =>
    `${base}/api/v1/mpesa/callback/b2c-balance?id=${id}&kind=${kind}&token=${sign(id, kind)}`;
  const response = await queryAccountBalance(shortcode, {
    environment,
    resultUrl: callback('result'),
    timeoutUrl: callback('timeout'),
  });
  if (String(response.responseCode) !== '0') throw new Error('Balance inquiry rejected');
  const inquiry: Inquiry = {
    id,
    requestedAt,
    conversation: idField.parse(response.conversationId),
    originator: idField.parse(response.originatorConversationId),
  };
  await redis.set(prefix + ':latest', inquiry, { ex: 600 });
  return true;
}

export async function receiveFloat(params: URLSearchParams, body: unknown) {
  const { prefix, sign } = configuration();
  const id = params.get('id'),
    kind = params.get('kind'),
    token = params.get('token');
  if (
    !id ||
    !['result', 'timeout'].includes(kind ?? '') ||
    !kind ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !timingSafeEqual(Buffer.from(token), Buffer.from(sign(id, kind)))
  )
    return;
  const parsed = resultSchema.safeParse(body);
  if (!parsed.success) return;
  const result = parsed.data.Result;
  const amount = readFloat(result);
  const answer: Answer =
    kind === 'timeout' ? { state: 'timeout' } : amount ? { state: 'confirmed', ...amount } : { state: 'failed' };
  await redis.set(
    answerKey(prefix, { id, conversation: result.ConversationID, originator: result.OriginatorConversationID }),
    answer,
    { nx: true, ex: 600 },
  );
}

export async function getFloat() {
  const { environment, shortcode, prefix } = configuration();
  const info = { environment, shortcode };
  const q = await redis.get<Inquiry>(prefix + ':latest');
  if (!q) return { ...info, state: 'idle' };
  const requestedAt = q.requestedAt;
  const expiresAt = requestedAt + lifetime * 1000;
  if (Date.now() >= expiresAt) return { ...info, requestedAt, state: 'expired' };
  const answer = await redis.get<Answer>(answerKey(prefix, q));
  return { ...info, requestedAt, expiresAt, ...(answer ?? { state: 'pending' }) };
}
