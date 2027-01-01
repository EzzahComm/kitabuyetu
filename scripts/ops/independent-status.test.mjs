import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectPublicStatus, buildStatusBundle, ORIGIN, PUBLIC_FILES } from './independent-status.mjs';
import {
  statusOnlyFor,
  STATUS_TTL_MS,
  SERVICE_KEYS,
} from '../../ops/project-impact-fallback/status-only/status-contract.mjs';
import { renderStatusOnly, loadStatus } from '../../ops/project-impact-fallback/status-only/status.mjs';
const now = Date.parse('2027-01-01T00:00:00.000Z');
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html' } });
const countyData = Array.from({ length: 47 }, (_, i) => ({
  code: String(i + 1).padStart(3, '0'),
  name: 'Synthetic county',
}));
function good(path) {
  if (path === '/api/health') return json({ app: 'kitabuyetu', status: 'ok', timestamp: new Date(now).toISOString() });
  if (path === '/') return html('<title>Kitabu Yetu | Hello</title>');
  if (path === '/api/v1/jurisdictions/counties') return json({ data: countyData });
  throw new Error('Unexpected path');
}
function monitor(handler = good) {
  const calls = [];
  const counts = new Map();
  const wait = async () => {};
  const fetcher = async (url, opts) => {
    assert.equal(new URL(url).origin, ORIGIN);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.headers.Authorization, undefined);
    assert.equal(new URL(url).search, '');
    const path = new URL(url).pathname;
    assert(['/api/health', '/', '/api/v1/jurisdictions/counties'].includes(path));
    const count = (counts.get(path) ?? 0) + 1;
    counts.set(path, count);
    calls.push(path);
    return handler(path, count);
  };
  return { calls, collect: () => collectPublicStatus({ fetcher, now: () => now, wait }) };
}

test('healthy observation has only three public GETs and unverified services remain unknown', async () => {
  const m = monitor();
  const r = await m.collect();
  assert.equal(m.calls.length, 3);
  assert.deepEqual(r, {
    schemaVersion: 2,
    checkedAt: new Date(now).toISOString(),
    state: 'operational',
    services: {
      web: 'operational',
      publicData: 'operational',
      reporting: 'unknown',
      payments: 'unknown',
      messaging: 'unknown',
    },
  });
  assert.equal(statusOnlyFor(r, now).state, 'operational');
});
test('bounded repeat failures report observed web outage; no provider assertions', async () => {
  const m = monitor((path) =>
    path === '/api/v1/jurisdictions/counties' ? good(path) : html('secret raw error text', 503),
  );
  const r = await m.collect();
  assert.equal(m.calls.length, 5);
  assert.equal(r.state, 'outage');
  assert.equal(r.services.web, 'outage');
  assert.equal(r.services.publicData, 'operational');
  assert.equal(r.services.payments, 'unknown');
  assert(!JSON.stringify(r).includes('secret raw error text'));
});
test('a transient failure is degraded, and both repeats failing public data do not imply global outage', async () => {
  const a = monitor((path, attempt) => (path === '/api/health' && attempt === 1 ? json({}, 502) : good(path)));
  assert.equal((await a.collect()).state, 'degraded');
  assert.equal(a.calls.length, 4);
  const b = monitor((path) => (path.includes('counties') ? json({}, 500) : good(path)));
  const r = await b.collect();
  assert.equal(r.state, 'degraded');
  assert.equal(r.services.publicData, 'outage');
  assert.equal(r.services.reporting, 'unknown');
});
test('401, 429, redirect, invalid shape, stale health and oversized bodies are never healthy or outage claims', async () => {
  for (const bad of [
    () => json({}, 401),
    () => json({}, 429),
    () => new Response(null, { status: 302, headers: { Location: 'https://example.org' } }),
    () => json({ arbitrary: 'malformed' }),
    () => json({ app: 'kitabuyetu', status: 'ok', timestamp: '2026-12-31T00:00:00.000Z' }),
    () => json({ huge: 'x'.repeat(600000) }),
  ]) {
    const m = monitor(() => bad());
    const r = await m.collect();
    assert.equal(r.state, 'unknown');
    assert.equal(m.calls.length, 6);
  }
});
test('all transport failures retry at most once and never include exception detail', async () => {
  const m = monitor(() => {
    throw new Error('private diagnostics');
  });
  const r = await m.collect();
  assert.equal(m.calls.length, 6);
  assert.equal(r.state, 'outage');
  assert(!JSON.stringify(r).includes('private diagnostics'));
});
test('stale/future, unexpected fields, inconsistent state and unsupported provider claims fail closed', async () => {
  const r = await monitor().collect();
  for (const [bad, t] of [
    [null, now],
    [r, now - 1],
    [r, now + STATUS_TTL_MS + 1],
    [{ ...r, checkedAt: '2027-02-30T00:00:00.000Z' }, now],
    [{ ...r, private: 'anything' }, now],
    [{ ...r, state: 'outage' }, now],
    [{ ...r, services: { ...r.services, payments: 'operational' } }, now],
  ]) {
    const validated = statusOnlyFor(bad, t);
    assert.equal(validated.state, 'unknown');
    assert(SERVICE_KEYS.every((k) => validated.services[k] === 'unknown'));
  }
});
test('status-only bundle is a fresh exact allowlist; no snapshot or arbitrary source assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ky-status-check-'));
  const dir = join(root, 'bundle');
  try {
    const r = await monitor().collect();
    await buildStatusBundle(dir, r, now);
    assert.deepEqual((await readdir(dir)).sort(), [...PUBLIC_FILES].sort());
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'status.json'), 'utf8')), r);
    assert.match(await readFile(join(dir, '_headers'), 'utf8'), /\/status\.json\s+Cache-Control: no-store/);
    await assert.rejects(buildStatusBundle(dir, r, now), { code: 'EEXIST' });
    await assert.rejects(buildStatusBundle(join(root, 'stale'), r, now + STATUS_TTL_MS + 1));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('browser contract only loads bounded same-origin status and clears expired verdict without snapshot request', async () => {
  const r = await monitor().collect();
  const record = await loadStatus(async (url, opts) => {
    assert.equal(url, './status.json');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.cache, 'no-store');
    assert.equal(opts.redirect, 'error');
    return json(r);
  });
  assert.deepEqual(record, r);
  assert.equal(await loadStatus(async () => json({ oversized: 'x'.repeat(5000) })), null);
  assert.equal(await loadStatus(async () => new Response('missing', { status: 404 })), null);
  const elements = Object.fromEntries(
    ['status', 'status-time', ...SERVICE_KEYS.map((k) => 'service-' + k)].map((k) => [k, { textContent: '' }]),
  );
  const doc = { getElementById: (key) => elements[key] };
  renderStatusOnly(doc, r, now);
  assert.match(elements.status.textContent, /responded successfully/);
  assert.equal(elements['service-payments'].textContent, 'Unknown');
  renderStatusOnly(doc, r, now + STATUS_TTL_MS + 1);
  assert.match(elements.status.textContent, /unknown/);
  assert.equal(elements['status-time'].textContent, '');
  assert.equal(elements['service-web'].textContent, 'Unknown');
});

test('optional independent Worker is disabled by default, only writes a bounded status key on schedule', async () => {
  const { createStatusWorker } = await import('../../ops/project-impact-fallback/status-only/worker.mjs');
  const record = await monitor().collect();
  let clock = now,
    calls = 0,
    value = null,
    writes = 0,
    gets = 0;
  const kv = {
    async put(key, body, options) {
      assert.equal(key, 'public-status-v2');
      assert.equal(options.expirationTtl, 600);
      assert(body.length < 4096);
      writes++;
      value = body;
    },
    async get(key, options) {
      assert.equal(key, 'public-status-v2');
      assert.equal(options.type, 'text');
      gets++;
      return value;
    },
  };
  const worker = createStatusWorker({
    collect: async () => {
      calls++;
      return record;
    },
    now: () => clock,
  });
  const event = { scheduledTime: now };
  const off = { MONITOR_ENABLED: 'false', STATUS_KV: kv };
  const on = { MONITOR_ENABLED: 'true', STATUS_KV: kv };
  const url = 'https://independent-status.example/status.json';
  await worker.scheduled(event, off);
  assert.equal(calls, 0);
  assert.equal((await worker.fetch(new Request(url), off)).status, 503);
  assert.equal(gets, 0);
  await worker.scheduled({ scheduledTime: now - 120001 }, on);
  assert.equal(calls, 0);
  await worker.scheduled(event, on);
  assert.equal(calls, 1);
  assert.equal(writes, 1);
  const response = await worker.fetch(new Request(url), on);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), record);
  assert.equal((await worker.fetch(new Request('https://independent-status.example/snapshot.json'), on)).status, 404);
  assert.equal((await worker.fetch(new Request('https://independent-status.example/private'), on)).status, 404);
  assert.equal((await worker.fetch(new Request(url, { method: 'POST' }), on)).status, 405);
  assert.equal((await worker.fetch(new Request(url + '?raw=1'), on)).status, 503);
  assert.equal(await (await worker.fetch(new Request(url, { method: 'HEAD' }), on)).text(), '');
  assert.equal(writes, 1);
  value = JSON.stringify({ ...record, hidden: 'private' });
  const rejected = await worker.fetch(new Request(url), on);
  assert.equal(rejected.status, 503);
  assert(!(await rejected.text()).includes('private'));
  value = JSON.stringify(record);
  clock = now + STATUS_TTL_MS + 1;
  assert.equal((await worker.fetch(new Request(url), on)).status, 503);
  const failedStore = {
    MONITOR_ENABLED: 'true',
    STATUS_KV: {
      get: async () => {
        throw new Error('private store error');
      },
    },
  };
  assert.equal((await worker.fetch(new Request(url), failedStore)).status, 503);
});

test('Worker packaging omits live record, source code and all snapshot assets; example has no active cron', async () => {
  const { buildWorkerPackage } = await import('./independent-status.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-worker-package-'));
  try {
    const dest = join(root, 'worker');
    await buildWorkerPackage(dest);
    const files = await readdir(join(dest, 'public'));
    assert.deepEqual(files.sort(), PUBLIC_FILES.filter((x) => x !== 'status.json').sort());
    assert(!files.includes('collector.mjs') && !files.includes('worker.mjs'));
    const config = await readFile(join(dest, 'wrangler.example.jsonc'), 'utf8');
    assert.match(config, /"MONITOR_ENABLED": "false"/);
    assert.match(config, /"crons": \[\]/);
    assert.match(config, /"workers_dev": false/);
    await assert.rejects(buildWorkerPackage(dest), { code: 'EEXIST' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Pages reader only reads sanitized KV status; no collector, writes or snapshot routes', async () => {
  const { createPagesStatusHandler } = await import('../../ops/project-impact-fallback/status-only/pages/read.mjs');
  const record = await monitor().collect();
  let reads = 0;
  let value = JSON.stringify(record);
  const read = createPagesStatusHandler({ now: () => now });
  const env = {
    MONITOR_ENABLED: 'true',
    STATUS_KV: {
      get: async (key) => {
        assert.equal(key, 'public-status-v2');
        reads++;
        return value;
      },
      put: () => {
        throw new Error('A public reader must not write');
      },
    },
    ASSETS: {
      fetch: () => {
        throw new Error('No arbitrary asset forwarding');
      },
    },
  };
  const request = (path, method = 'GET', overrides = {}) =>
    read({ request: new Request('https://status.example' + path, { method }), env: { ...env, ...overrides } });
  assert.equal((await request('/status.json', 'GET', { MONITOR_ENABLED: 'false' })).status, 503);
  assert.equal(reads, 0);
  const valid = await request('/status.json');
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await valid.json(), record);
  assert.equal((await request('/snapshot.json')).status, 404);
  assert.equal((await request('/private')).status, 404);
  assert.equal((await request('/status.json', 'POST')).status, 405);
  assert.equal((await request('/status.json?raw=1')).status, 503);
  assert.equal(reads, 1);
  value = JSON.stringify({ ...record, private: 'hidden' });
  const invalid = await request('/status.json');
  assert.equal(invalid.status, 503);
  assert(!(await invalid.text()).includes('hidden'));
  assert.equal(await (await request('/status.json', 'HEAD')).text(), '');
});

test('Pages monitor is scheduled-only and has no public read surface', async () => {
  const { createScheduledMonitor } = await import('../../ops/project-impact-fallback/status-only/pages/monitor.mjs');
  const record = await monitor().collect();
  let writes = 0;
  let collects = 0;
  const worker = createScheduledMonitor({
    now: () => now,
    collect: async () => {
      collects++;
      return record;
    },
  });
  const env = {
    MONITOR_ENABLED: 'true',
    STATUS_KV: {
      put: async (key, body, options) => {
        assert.equal(key, 'public-status-v2');
        assert.deepEqual(JSON.parse(body), record);
        assert.equal(options.expirationTtl, 600);
        writes++;
      },
      get: () => {
        throw new Error('Monitor must not read for public requests');
      },
    },
  };
  assert.equal((await worker.fetch(new Request('https://monitor.example/status.json'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://monitor.example/', { method: 'POST' }), env)).status, 404);
  await worker.scheduled({ scheduledTime: now }, { ...env, MONITOR_ENABLED: 'false' });
  assert.equal(collects, 0);
  assert.equal(writes, 0);
  await worker.scheduled({ scheduledTime: now }, env);
  assert.equal(collects, 1);
  assert.equal(writes, 1);
});

test('external-DNS Pages package includes exact public shell, restricted route and disabled separate monitor', async () => {
  const { buildPagesPackage } = await import('./independent-status.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-pages-package-'));
  const out = join(root, 'bundle');
  try {
    await buildPagesPackage(out);
    const publicFiles = await readdir(join(out, 'pages', 'public'));
    assert.deepEqual(
      publicFiles.sort(),
      [...PUBLIC_FILES.filter((file) => file !== 'status.json'), '404.html', '_routes.json'].sort(),
    );
    const jsonFile = async (file) => JSON.parse(await readFile(join(out, file), 'utf8'));
    assert.deepEqual(await jsonFile('pages/public/_routes.json'), {
      version: 1,
      include: ['/status.json'],
      exclude: [],
    });
    assert.match(await readFile(join(out, 'pages/public/404.html'), 'utf8'), /public status information only/);
    const pages = await jsonFile('pages/wrangler.example.json');
    const worker = await jsonFile('monitor/wrangler.example.json');
    for (const config of [pages, worker]) {
      assert.equal(config.vars.MONITOR_ENABLED, 'false');
      assert.equal(config.kv_namespaces[0].id, 'REPLACE_WITH_APPROVED_STATUS_KV_ID');
      assert(!config.routes);
    }
    assert.equal(pages.pages_build_output_dir, './public');
    assert.equal(worker.workers_dev, false);
    assert.equal(worker.preview_urls, false);
    assert.deepEqual(worker.triggers.crons, []);
    assert.deepEqual(await readdir(join(out, 'pages', 'functions')), ['status.json.js']);
    assert.match(
      await readFile(join(out, 'pages/functions/status.json.js'), 'utf8'),
      /export \{ onRequest \} from '..\/lib\/pages\/read.mjs'/,
    );
    await assert.rejects(buildPagesPackage(out), { code: 'EEXIST' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cPanel bundle strictly separates static public assets from private Node collector', async () => {
  const { buildCpanelPackage } = await import('./independent-status.mjs');
  const { STATIC_FILES } = await import('../../ops/project-impact-fallback/status-only/truehost/publish.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-cpanel-package-'));
  const dest = join(root, 'cpanel');
  try {
    await buildCpanelPackage(dest);
    assert.deepEqual((await readdir(join(dest, 'public'))).sort(), [...STATIC_FILES].sort());
    assert.deepEqual((await readdir(join(dest, 'private'))).sort(), [
      'collector.mjs',
      'status-contract.mjs',
      'truehost',
    ]);
    assert.equal((await stat(join(dest, 'private'))).mode & 0o077, 0);
    const rules = await readFile(join(dest, 'public', '.htaccess'), 'utf8');
    assert.match(rules, /Options -Indexes -MultiViews -ExecCGI/);
    assert.match(rules, /Cache-Control "no-store"/);
    assert.match(rules, /RewriteRule \^ - \[R=404,L\]/);
    assert(!rules.includes('snapshot.json'));
    await assert.rejects(buildCpanelPackage(dest), { code: 'EEXIST' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cPanel collector defaults disabled, atomically publishes exact sanitized record, leaves no temp public files', async () => {
  const { buildCpanelPackage } = await import('./independent-status.mjs');
  const { STATIC_FILES, publishStatusFile } =
    await import('../../ops/project-impact-fallback/status-only/truehost/publish.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-cpanel-publish-'));
  const dest = join(root, 'cpanel');
  try {
    await buildCpanelPackage(dest);
    const publicDir = join(dest, 'public');
    const privateDir = join(dest, 'private');
    const r = await monitor().collect();
    let calls = 0;
    const options = {
      publicDir,
      privateDir,
      now: () => now,
      collect: async () => {
        calls++;
        return r;
      },
    };
    assert.deepEqual(await publishStatusFile(options), { updated: false, reason: 'disabled' });
    assert.equal(calls, 0);
    assert.deepEqual(await publishStatusFile({ ...options, enabled: true }), { updated: true, state: r.state });
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(await readFile(join(publicDir, 'status.json'), 'utf8')), r);
    assert.equal((await stat(join(publicDir, 'status.json'))).mode & 0o777, 0o644);
    assert.deepEqual((await readdir(publicDir)).sort(), [...STATIC_FILES, 'status.json'].sort());
    assert.deepEqual((await readdir(privateDir)).sort(), ['collector.mjs', 'status-contract.mjs', 'truehost']);
    // The operator-managed certificate folder is permitted, never populated
    // by this collector.
    await mkdir(join(publicDir, '.well-known'));
    await publishStatusFile({ ...options, enabled: true });
    const before = await readFile(join(publicDir, 'status.json'), 'utf8');
    await assert.rejects(
      publishStatusFile({ ...options, enabled: true, collect: async () => ({ ...r, private: 'no' }) }),
      /Invalid public status/,
    );
    assert.equal(await readFile(join(publicDir, 'status.json'), 'utf8'), before);
    await assert.rejects(
      publishStatusFile({ ...options, enabled: true, now: () => now + STATUS_TTL_MS + 1 }),
      /Invalid public status/,
    );
    assert.equal(await readFile(join(publicDir, 'status.json'), 'utf8'), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cPanel publisher rejects mixed webroot, nested/insecure private directory and symbolic status file before probes', async () => {
  const { buildCpanelPackage } = await import('./independent-status.mjs');
  const { publishStatusFile } = await import('../../ops/project-impact-fallback/status-only/truehost/publish.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-cpanel-deny-'));
  const dest = join(root, 'cpanel');
  try {
    await buildCpanelPackage(dest);
    const publicDir = join(dest, 'public');
    const privateDir = join(dest, 'private');
    let collects = 0;
    const options = {
      publicDir,
      privateDir,
      enabled: true,
      collect: async () => {
        collects++;
        return monitor().collect();
      },
      now: () => now,
    };
    await assert.rejects(publishStatusFile({ ...options, privateDir: dest }), /separate owner-only/);
    await chmod(privateDir, 0o755);
    await assert.rejects(publishStatusFile(options), /separate owner-only/);
    await chmod(privateDir, 0o700);
    await writeFile(join(publicDir, 'private.txt'), 'synthetic');
    await assert.rejects(publishStatusFile(options), /Unexpected file/);
    await rm(join(publicDir, 'private.txt'));
    await symlink(join(privateDir, 'collector.mjs'), join(publicDir, 'status.json'));
    await assert.rejects(publishStatusFile(options), /Unexpected file/);
    assert.equal(collects, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('cPanel status root rejects linked or unexpected TLS challenge paths, permits only safe provider tokens', async () => {
  const { buildCpanelPackage } = await import('./independent-status.mjs');
  const { publishStatusFile } = await import('../../ops/project-impact-fallback/status-only/truehost/publish.mjs');
  const root = await mkdtemp(join(tmpdir(), 'ky-cpanel-cert-'));
  const dest = join(root, 'cpanel');
  try {
    await buildCpanelPackage(dest);
    const publicDir = join(dest, 'public');
    const privateDir = join(dest, 'private');
    const certRoot = join(publicDir, '.well-known');
    const external = join(privateDir, 'test-private');
    const acme = join(certRoot, 'acme-challenge');
    await mkdir(certRoot);
    await mkdir(external);
    await writeFile(join(external, 'secret'), 'synthetic private content');
    let calls = 0;
    const r = await monitor().collect();
    const opts = {
      publicDir,
      privateDir,
      enabled: true,
      now: () => now,
      collect: async () => {
        calls++;
        return r;
      },
    };
    await symlink(external, acme);
    await assert.rejects(publishStatusFile(opts), /Unexpected certificate/);
    await rm(acme);
    await mkdir(acme);
    const target = join(acme, 'synthetic_token');
    await symlink(join(external, 'secret'), target);
    await assert.rejects(publishStatusFile(opts), /Unexpected certificate/);
    await rm(target);
    await link(join(external, 'secret'), target);
    await assert.rejects(publishStatusFile(opts), /Unsafe certificate/);
    await rm(target);
    await writeFile(join(acme, 'bad-token.txt'), 'invalid');
    await assert.rejects(publishStatusFile(opts), /Unexpected certificate/);
    await rm(join(acme, 'bad-token.txt'));
    await writeFile(target, 'synthetic certificate challenge token');
    assert.equal(calls, 0);
    await publishStatusFile(opts);
    assert.equal(calls, 1);
    assert.equal(await readFile(target, 'utf8'), 'synthetic certificate challenge token');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
