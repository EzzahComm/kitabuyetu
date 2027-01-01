import { createStatusWorker } from '../worker.mjs';

// A separate scheduled Worker can publish the one public-status key but has
// no inbound route, assets or status-reading endpoint.
export function createScheduledMonitor(options) {
  const monitor = createStatusWorker(options);
  return {
    fetch: () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } }),
    scheduled: (event, env) => monitor.scheduled(event, env),
  };
}

export default createScheduledMonitor();
