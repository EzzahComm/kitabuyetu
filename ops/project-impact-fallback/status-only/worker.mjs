import { collectPublicStatus } from './collector.mjs';
import { STATUS_TTL_MS, statusOnlyFor } from './status-contract.mjs';

const STATUS_KEY = 'public-status-v2';
const ASSETS = new Set(['/', '/index.html', '/styles.css', '/status.mjs', '/status-contract.mjs']);
const headers = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const unavailable = (head = false) => new Response(head ? null : '{"status":"unknown"}', { status: 503, headers });
export function createStatusWorker({ collect = collectPublicStatus, now = Date.now } = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const head = request.method === 'HEAD';
      if (request.method !== 'GET' && !head)
        return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } });
      if (url.pathname !== '/status.json') {
        // Static assets are normally served directly by the independent CDN.
        // Never pass through arbitrary paths, including snapshot/private URLs.
        if (ASSETS.has(url.pathname) && !url.search && env.ASSETS) return env.ASSETS.fetch(request);
        return new Response(null, { status: 404, headers });
      }
      if (url.search || env.MONITOR_ENABLED !== 'true' || !env.STATUS_KV) return unavailable(head);
      try {
        const raw = await env.STATUS_KV.get(STATUS_KEY, { type: 'text' });
        if (typeof raw !== 'string' || raw.length > 4096) return unavailable(head);
        const record = JSON.parse(raw);
        if (!statusOnlyFor(record, now()).checkedAt) return unavailable(head);
        return new Response(head ? null : JSON.stringify(record) + '\n', { status: 200, headers });
      } catch {
        return unavailable(head);
      }
    },
    async scheduled(event, env) {
      if (env.MONITOR_ENABLED !== 'true' || !env.STATUS_KV) return;
      // Ignore stale deliveries instead of running a burst of delayed probes.
      if (
        !Number.isFinite(event.scheduledTime) ||
        event.scheduledTime > now() + 30_000 ||
        now() - event.scheduledTime > 120_000
      )
        return;
      const record = await collect();
      if (!statusOnlyFor(record, now()).checkedAt) throw new Error('Invalid public status observation');
      // Exactly one small, sanitized public key per scheduled check. Expiry at
      // the origin and time validation in both Worker and browser fail closed
      // under stale replication or a failed future schedule.
      await env.STATUS_KV.put(STATUS_KEY, JSON.stringify(record), { expirationTtl: STATUS_TTL_MS / 1000 });
    },
  };
}

export default createStatusWorker();
