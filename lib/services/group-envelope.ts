import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod/v3';
const eventSchema = z
  .object({
    ref: z.string().regex(/^[a-f0-9]{32}$/),
    milestone: z.enum([
      'registration',
      'day1',
      'day3',
      'day7',
      'day14',
      'day30',
      'stalled',
      'activation_check',
      'activated',
      'retention7',
      'retention30',
      'suppressed',
    ]),
    taskId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  })
  .strict();
export type GroupEvent = z.infer<typeof eventSchema>;
function mac(time: string, body: string) {
  const key = process.env.KY_GROUP_SIGNING_KEY;
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw Error('Missing group signing key');
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(time + '.' + body)
    .digest();
}
export function destination(url: string) {
  if (!/^https:\/\/[a-z0-9.-]+\/ky\/group-review$/.test(url) || new URL(url).hostname.endsWith('zapier.com'))
    throw Error('Invalid group review destination');
  mac('', '');
  return url;
}
export function verifyEvent(time: string, signature: string, body: string) {
  if (
    !/^\d{13}$/.test(time) ||
    Math.abs(Date.now() - Number(time)) > 300000 ||
    Buffer.byteLength(body) > 512 ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(mac(time, body), Buffer.from(signature, 'hex'))
  )
    throw Error('Invalid group envelope');
  return eventSchema.parse(JSON.parse(body));
}
export async function deliver(url: string, event: GroupEvent) {
  const body = JSON.stringify(eventSchema.parse(event)),
    time = String(Date.now());
  const response = await fetch(destination(url), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
    headers: {
      'Content-Type': 'application/json',
      'x-ky-time': time,
      'x-ky-signature': mac(time, body).toString('hex'),
    },
    body,
  });
  if (!response.ok || (await response.json()).accepted !== event.ref + ':' + event.milestone)
    throw Error('Missing receiver acknowledgement');
}
