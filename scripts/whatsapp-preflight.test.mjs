import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const config = {
  WHATSAPP_ACCESS_TOKEN: 'synthetic-token',
  WHATSAPP_APP_SECRET: 'synthetic-secret',
  WHATSAPP_VERIFY_TOKEN: 'synthetic-verify',
  WHATSAPP_GRAPH_VERSION: 'v25.0',
  WHATSAPP_BUSINESS_ID: '123',
  WHATSAPP_PHONE_ID: '456',
};
for (const [label, override, status] of [
  ['paused', {}, 0],
  ['missing credential', { WHATSAPP_APP_SECRET: '' }, 1],
  ['wrong ID', { WHATSAPP_PHONE_ID: '123' }, 1],
  ['live sends', { WHATSAPP_LIVE_SENDS: 'true' }, 1],
  ['live payments', { WHATSAPP_PAYMENTS_LIVE_ENABLED: 'true' }, 1],
  ['public secret', { NEXT_PUBLIC_WHATSAPP_ACCESS_TOKEN: 'synthetic-token' }, 1],
  ['unpinned version', { WHATSAPP_GRAPH_VERSION: 'latest' }, 1],
]) {
  test(label, () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./whatsapp-preflight.mjs', import.meta.url))], {
      env: { ...config, ...override },
      encoding: 'utf8',
    });
    assert.equal(result.status, status);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-/);
  });
}
