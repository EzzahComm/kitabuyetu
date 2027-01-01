import { SERVICE_KEYS, STATUS_TTL_MS, statusOnlyFor } from './status-contract.mjs';

const labels = {
  operational: 'Observed reachable',
  degraded: 'Observed degraded',
  outage: 'Observed unavailable',
  unknown: 'Unknown',
};
export function renderStatusOnly(doc, record, now = Date.now()) {
  const status = statusOnlyFor(record, now);
  doc.getElementById('status').textContent = {
    operational: 'Monitored public endpoints responded successfully. Other services may be unverified.',
    degraded: 'The last independent check observed a partial or intermittent problem with public service access.',
    outage: 'The monitor repeatedly could not reach the public website and liveness endpoint.',
    unknown: 'Current service status is unknown. No fresh validated independent observation is available.',
  }[status.state];
  doc.getElementById('status-time').textContent = status.checkedAt ? 'Last checked: ' + status.checkedAt : '';
  for (const key of SERVICE_KEYS) doc.getElementById('service-' + key).textContent = labels[status.services[key]];
}
export async function loadStatus(fetcher = fetch) {
  try {
    const response = await fetcher('./status.json', {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok || !response.body) return null;
    // Bounded streaming: avoid buffering an accidentally misconfigured origin.
    const reader = response.body.getReader();
    let bytes = 0;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let body = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 4096) return null;
        body += decoder.decode(value, { stream: true });
      }
      return JSON.parse(body + decoder.decode());
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    return null;
  }
}
if (typeof document !== 'undefined') {
  let record = null;
  let loading = false;
  const refresh = document.getElementById('refresh');
  let expiryTimer;
  const paint = () => {
    clearTimeout(expiryTimer);
    const now = Date.now();
    renderStatusOnly(document, record, now);
    const valid = statusOnlyFor(record, now);
    if (valid.checkedAt)
      expiryTimer = setTimeout(paint, Math.max(1, Date.parse(valid.checkedAt) + STATUS_TTL_MS + 1 - now));
  };
  async function reload() {
    if (loading) return;
    loading = true;
    refresh.disabled = true;
    try {
      // Hide prior verdict if a fresh fetch fails; never re-stamp cached data.
      record = await loadStatus();
      paint();
    } finally {
      loading = false;
      refresh.disabled = false;
    }
  }
  refresh.addEventListener('click', () => void reload());
  void reload();
  // No network polling. The local timer only invalidates aging status.
  setInterval(paint, 15000);
  document.addEventListener('visibilitychange', paint);
  window.addEventListener('focus', paint);
}
