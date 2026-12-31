// This independent static host never calls the Kitabu Yetu API, authenticates,
// writes, or stores private data. Text is rendered with textContent only.
const day = 86400000;
const exact = (obj, keys) =>
  obj !== null &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((k) => Object.hasOwn(obj, k));
const date = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const timestamp = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v) &&
  date(v.slice(0, 10)) &&
  Number.isFinite(Date.parse(v));
const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const bounded = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n;

export function statusFor(record, now = Date.now()) {
  // A stale, missing or ambiguous verdict is UNKNOWN, never operational.
  if (
    !exact(record, ['schemaVersion', 'checkedAt', 'state']) ||
    record.schemaVersion !== 1 ||
    !timestamp(record.checkedAt) ||
    Date.parse(record.checkedAt) > now ||
    now - Date.parse(record.checkedAt) > 10 * 60000 ||
    !['operational', 'degraded', 'outage'].includes(record.state)
  )
    return { state: 'unknown', checkedAt: null };
  return { state: record.state, checkedAt: record.checkedAt };
}
export function publicSnapshot(record, now = Date.now()) {
  if (
    !exact(record, ['schemaVersion', 'audience', 'releaseId', 'reviewedAt', 'expiresAt', 'snapshot']) ||
    record.schemaVersion !== 1 ||
    record.audience !== 'public' ||
    !bounded(record.releaseId, 64) ||
    !timestamp(record.reviewedAt) ||
    !timestamp(record.expiresAt) ||
    Date.parse(record.reviewedAt) > now ||
    Date.parse(record.expiresAt) <= now ||
    Date.parse(record.expiresAt) - Date.parse(record.reviewedAt) > 7 * day
  )
    return null;
  const s = record.snapshot;
  if (
    !exact(s, ['schemaVersion', 'range', 'generatedAt', 'lastReviewedAt', 'indicators']) ||
    s.schemaVersion !== 1 ||
    !exact(s.range, ['from', 'to']) ||
    !date(s.range.from) ||
    !date(s.range.to) ||
    Date.parse(s.range.from) > Date.parse(s.range.to) ||
    Date.parse(s.range.to) - Date.parse(s.range.from) > 366 * day ||
    !timestamp(s.generatedAt) ||
    !timestamp(s.lastReviewedAt) ||
    Date.parse(s.lastReviewedAt) > Date.parse(s.generatedAt) ||
    Date.parse(s.generatedAt) > Date.parse(record.reviewedAt) ||
    !Array.isArray(s.indicators) ||
    !int(s.indicators.length, 1, 12)
  )
    return null;
  const keys = new Set();
  for (const i of s.indicators) {
    if (
      !exact(i, ['code', 'version', 'name', 'unit', 'aggregation', 'summary', 'observed', 'missing', 'lastPeriod']) ||
      !bounded(i.code, 50) ||
      !/^[a-z][a-z0-9_]{0,49}$/.test(i.code) ||
      !int(i.version, 1, 10000) ||
      !bounded(i.name, 120) ||
      !bounded(i.unit, 40) ||
      !['sum', 'latest'].includes(i.aggregation) ||
      typeof i.summary !== 'string' ||
      !/^-?(0|[1-9]\d{0,15})(\.\d{1,4})?$/.test(i.summary) ||
      !int(i.observed, 1, 2000) ||
      !int(i.missing, 0, 2000) ||
      !date(i.lastPeriod) ||
      i.lastPeriod < s.range.from ||
      i.lastPeriod > s.range.to ||
      keys.has(i.code + ':' + i.version)
    )
      return null;
    keys.add(i.code + ':' + i.version);
  }
  return record;
}

async function read(name) {
  try {
    const r = await fetch('./' + name, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return null;
    const raw = await r.text();
    return raw.length <= 32768 ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export function renderStatus(doc, record, now = Date.now()) {
  const s = statusFor(record, now);
  doc.getElementById('status').textContent = {
    unknown: 'Current service status is unknown. No fresh independent check is available.',
    operational: 'The last independent check reported operational service.',
    degraded: 'The last independent check reported degraded service.',
    outage: 'The last independent check reported an outage.',
  }[s.state];
  doc.getElementById('status-time').textContent = s.checkedAt
    ? 'Last checked: ' + new Date(s.checkedAt).toISOString()
    : '';
}
export function renderSnapshot(doc, record, now = Date.now()) {
  const container = doc.getElementById('snapshot');
  container.replaceChildren();
  const r = publicSnapshot(record, now);
  const verdict = doc.getElementById('snapshot-status');
  if (!r) {
    verdict.textContent = 'No current approved public snapshot is available. Private reports are unavailable here.';
    return;
  }
  verdict.textContent =
    'Read-only historical report for ' +
    r.snapshot.range.from +
    ' to ' +
    r.snapshot.range.to +
    '. Reviewed ' +
    r.reviewedAt +
    '. Expires ' +
    r.expiresAt +
    '. These are reported values, not live results.';
  for (const i of r.snapshot.indicators) {
    const item = doc.createElement('div');
    item.className = 'metric';
    const title = doc.createElement('span');
    title.textContent = i.name + ' (v' + i.version + ')';
    const value = doc.createElement('strong');
    value.textContent = i.summary + ' ' + i.unit;
    const caption = doc.createElement('small');
    caption.textContent =
      (i.aggregation === 'sum' ? 'Sum of observed periods' : 'Latest approved period') +
      ' · ' +
      i.observed +
      ' observed, ' +
      i.missing +
      ' explicitly missing reporting rows. Unreported periods are not zero.';
    item.append(title, value, caption);
    container.append(item);
  }
}
if (typeof document !== 'undefined') {
  // No perpetual network polling. Re-evaluate expiry on a local timer using
  // the last validated data, and fetch fresh files only upon an explicit reload.
  const [status, snapshot] = await Promise.all([read('status.json'), read('snapshot.json')]);
  const paint = () => {
    renderStatus(document, status);
    renderSnapshot(document, snapshot);
  };
  paint();
  setInterval(paint, 60000);
}
