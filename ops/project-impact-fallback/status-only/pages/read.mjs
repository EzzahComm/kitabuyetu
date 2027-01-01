import { createStatusWorker } from '../worker.mjs';

// The public Pages function only reads the same strictly validated KV record.
// It cannot run the collector or forward to arbitrary assets/origins.
export function createPagesStatusHandler({ now = Date.now } = {}) {
  const reader = createStatusWorker({
    now,
    collect: async () => {
      throw new Error('The public status reader cannot collect observations');
    },
  });
  return ({ request, env }) =>
    reader.fetch(request, { MONITOR_ENABLED: env.MONITOR_ENABLED, STATUS_KV: env.STATUS_KV });
}

export const onRequest = createPagesStatusHandler();
