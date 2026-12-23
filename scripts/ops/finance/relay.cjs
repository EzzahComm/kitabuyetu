// Load only on a dedicated Node-RED runtime. No credentials travel on msg.
const { createHmac, timingSafeEqual } = require('node:crypto');
module.exports = async function relay(input, context) {
  const secret = process.env.FINANCE_NOTICE_SECRET;
  const hook = process.env.FINANCE_ZAPIER_HOOK;
  if (
    !secret ||
    secret.length < 32 ||
    !hook ||
    !/^https:\/\/hooks\.zapier\.com\/hooks\/catch\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/.test(hook)
  )
    return 503;
  const { payload, timestamp, signature } = input || {};
  if (
    typeof payload !== 'string' ||
    payload.length > 512 ||
    !Number.isSafeInteger(timestamp) ||
    Math.abs(Date.now() - timestamp) > 300000 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return 401;
  const expected = createHmac('sha256', secret)
    .update(timestamp + '.' + payload)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return 401;
  let data;
  try {
    data = JSON.parse(payload);
  } catch {
    return 400;
  }
  const { eventId, requestId, batch, kind } = data || {};
  if (
    requestId !== 'FIN-20261216-01' ||
    !['A', 'B'].includes(batch) ||
    !['submit', 'approve', 'reject', 'reminder', 'escalation'].includes(kind) ||
    typeof eventId !== 'string' ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-[a-z]+$/.test(eventId) ||
    !eventId.endsWith('-' + kind)
  )
    return 400;
  const state = context.get(eventId);
  if (state === 'sent') return 204;
  if (state > Date.now()) return 503;
  context.set(eventId, Date.now() + 15000);
  try {
    const result = await fetch(hook, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId, requestId, batch, kind }),
    });
    if (!result.ok) return 502;
    context.set(eventId, 'sent');
    return 204;
  } catch {
    return 502;
  } finally {
    if (context.get(eventId) !== 'sent') context.set(eventId, 0);
  }
};
