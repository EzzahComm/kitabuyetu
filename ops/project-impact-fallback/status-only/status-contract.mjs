// Public status-only artifact. No report fields, identifiers, endpoints, secrets,
// provider errors or customer data can enter this contract.
export const STATUS_TTL_MS = 10 * 60_000;
export const SERVICE_KEYS = ['web', 'publicData', 'reporting', 'payments', 'messaging'];
const states = ['operational', 'degraded', 'outage', 'unknown'];
const exact = (v, keys) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((key) => Object.hasOwn(v, key));
const fresh = (v, now) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)) return false;
  const time = Date.parse(v);
  return Number.isFinite(time) && new Date(time).toISOString() === v && time <= now && now - time <= STATUS_TTL_MS;
};
export const allUnknown = () => Object.fromEntries(SERVICE_KEYS.map((key) => [key, 'unknown']));

export function overallState(services) {
  // This verdict describes monitored public endpoints only, never all services.
  if (services.web === 'outage') return 'outage';
  if (services.web === 'operational' && services.publicData === 'operational') return 'operational';
  if (services.web === 'unknown' && services.publicData === 'unknown') return 'unknown';
  return 'degraded';
}

export function statusOnlyFor(record, now = Date.now()) {
  const unknown = { checkedAt: null, state: 'unknown', services: allUnknown() };
  if (
    !exact(record, ['schemaVersion', 'checkedAt', 'state', 'services']) ||
    record.schemaVersion !== 2 ||
    !fresh(record.checkedAt, now) ||
    !exact(record.services, SERVICE_KEYS) ||
    !SERVICE_KEYS.every((key) => states.includes(record.services[key])) ||
    // No external monitor evidence exists for these private/provider workflows.
    // Refuse rather than publish unsupported healthy or outage assertions.
    !['reporting', 'payments', 'messaging'].every((key) => record.services[key] === 'unknown') ||
    overallState(record.services) !== record.state
  )
    return unknown;
  return { checkedAt: record.checkedAt, state: record.state, services: record.services };
}
