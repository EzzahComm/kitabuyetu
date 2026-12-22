// Run inside the target server environment. Never print credentials or provider bodies.
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { 'production-probe': { type: 'boolean' } } });
const failures = [];
if (values['production-probe']) {
  // No credentials, recipient, challenge token or valid event sent to production.
  for (const [method, status, body] of [
    ['GET', 403, 'Forbidden'],
    ['POST', 401, 'Invalid signature'],
  ]) {
    try {
      const response = await fetch('https://kitabuyetu.co.ke/api/v1/webhooks/whatsapp', {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        ...(method === 'POST' && { body: '{}', headers: { 'Content-Type': 'application/json' } }),
      });
      if (response.status !== status || (await response.text()) !== body) {
        failures.push(method + ' expected application rejection ' + status + ', received ' + response.status);
      }
    } catch {
      failures.push(method + ' request failed');
    }
  }
} else {
  const env = process.env;
  for (const suffix of ['ACCESS_TOKEN', 'APP_SECRET', 'VERIFY_TOKEN', 'PHONE_ID', 'BUSINESS_ID', 'GRAPH_VERSION']) {
    const key = 'WHATSAPP_' + suffix;
    const value = env[key] || '';
    if (
      !value ||
      /\s/.test(value) ||
      (suffix.endsWith('_ID') && !/^[1-9]\d*$/.test(value)) ||
      (suffix === 'GRAPH_VERSION' && !/^v[1-9]\d*\.0$/.test(value))
    )
      failures.push('Missing or invalid ' + key);
  }
  if (env.WHATSAPP_PHONE_ID && env.WHATSAPP_PHONE_ID === env.WHATSAPP_BUSINESS_ID)
    failures.push('Sender and account IDs must differ');
  for (const key of Object.keys(env)) {
    if (/^NEXT_PUBLIC_(WHATSAPP_(ACCESS_TOKEN|APP_SECRET|VERIFY_TOKEN))$/.test(key))
      failures.push('Public secret variable ' + key);
  }
  for (const key of [
    'WHATSAPP_LIVE_SENDS',
    'WHATSAPP_TEMPLATE_SENDS_ENABLED',
    'WHATSAPP_PAYMENTS_ENABLED',
    'WHATSAPP_PAYMENTS_LIVE_ENABLED',
    'WHATSAPP_LIFECYCLE_SENDS',
    'WHATSAPP_BILLING_ENABLED',
    'COMMUNICATION_BILLING_ENABLED',
    'COMMUNICATION_LIVE_PAYMENTS_ENABLED',
    'COMMUNICATION_TOPUPS_ENABLED',
  ]) {
    if (env[key] !== undefined && env[key] !== 'false') failures.push('Disable ' + key + ' for preflight');
  }
}
for (const failure of failures) console.error(failure);
if (failures.length) process.exitCode = 1;
else process.stdout.write('Preflight passed. Signed provider acceptance still required.\n');
