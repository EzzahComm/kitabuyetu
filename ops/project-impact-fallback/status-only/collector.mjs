import { allUnknown, overallState } from './status-contract.mjs';

// Fixed public HTTPS origin; no caller-supplied URL, secrets, cookies, redirects,
// authenticated endpoints, cron routes, payments, messages or data mutations.
export const ORIGIN = 'https://kitabuyetu.co.ke';

const probes = [
  {
    key: 'liveness',
    path: '/api/health',
    limit: 4096,
    type: 'application/json',
    valid(body, now) {
      const value = JSON.parse(body);
      const timestamp = typeof value.timestamp === 'string' ? Date.parse(value.timestamp) : NaN;
      return (
        value.app === 'kitabuyetu' &&
        value.status === 'ok' &&
        Number.isFinite(timestamp) &&
        timestamp <= now + 30_000 &&
        now - timestamp <= 120_000
      );
    },
  },
  {
    key: 'landing',
    path: '/',
    limit: 512 * 1024,
    type: 'text/html',
    valid: (body) => /<title>[^<]*Kitabu Yetu/i.test(body),
  },
  {
    key: 'publicData',
    path: '/api/v1/jurisdictions/counties',
    limit: 64 * 1024,
    type: 'application/json',
    valid(body) {
      const { data } = JSON.parse(body);
      return (
        Array.isArray(data) &&
        data.length === 47 &&
        data.every((c) => c && typeof c.code === 'string' && /^\d{3}$/.test(c.code) && typeof c.name === 'string') &&
        new Set(data.map((c) => c.code)).size === 47
      );
    },
  },
];

async function readBounded(response, maxBytes) {
  if (!response.body) throw new Error('No response stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0,
    text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('Response exceeds bound');
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function probe(check, fetcher, now) {
  let response;
  try {
    response = await fetcher(ORIGIN + check.path, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal: AbortSignal.timeout(4500),
      headers: { Accept: check.type },
    });
  } catch {
    return 'failed';
  }
  // Rate limits, access restrictions, unexpected redirects and invalid payloads
  // are not evidence of outages; don't mislabel them.
  if (response.status >= 500 && response.status <= 599) {
    await response.body?.cancel().catch(() => {});
    return 'failed';
  }
  if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().startsWith(check.type)) {
    await response.body?.cancel().catch(() => {});
    return 'unknown';
  }
  try {
    return check.valid(await readBounded(response, check.limit), now()) ? 'pass' : 'unknown';
  } catch {
    return 'unknown';
  }
}
const classify = (first, second) =>
  first === 'pass'
    ? 'operational'
    : second === 'pass'
      ? 'degraded'
      : first === 'failed' && second === 'failed'
        ? 'outage'
        : 'unknown';

export async function collectPublicStatus({
  fetcher = fetch,
  now = Date.now,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const initial = await Promise.all(probes.map((check) => probe(check, fetcher, now)));
  // One retry only for non-success. Bound request count and prevent a momentary
  // network hiccup from becoming an outage claim. No provider checks.
  const recheck = initial.some((v) => v !== 'pass');
  if (recheck) await wait(1500);
  const final = await Promise.all(
    probes.map((check, i) => (initial[i] === 'pass' ? 'pass' : probe(check, fetcher, now))),
  );
  const results = Object.fromEntries(probes.map((check, i) => [check.key, classify(initial[i], final[i])]));
  const web =
    results.liveness === 'operational' && results.landing === 'operational'
      ? 'operational'
      : results.liveness === 'outage' && results.landing === 'outage'
        ? 'outage'
        : results.liveness === 'unknown' && results.landing === 'unknown'
          ? 'unknown'
          : 'degraded';
  const services = { ...allUnknown(), web, publicData: results.publicData };
  return { schemaVersion: 2, checkedAt: new Date(now()).toISOString(), state: overallState(services), services };
}
