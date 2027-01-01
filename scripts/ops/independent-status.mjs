import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { statusOnlyFor } from '../../ops/project-impact-fallback/status-only/status-contract.mjs';

// Local package generator: the portable collector is also used by the
// optional independent Worker. No host/provider credentials are read.
import { collectPublicStatus, ORIGIN } from '../../ops/project-impact-fallback/status-only/collector.mjs';
export { collectPublicStatus, ORIGIN };
const source = fileURLToPath(new URL('../../ops/project-impact-fallback/', import.meta.url));
export const PUBLIC_FILES = [
  'index.html',
  'styles.css',
  'status.mjs',
  'status-contract.mjs',
  '_headers',
  'status.json',
];

export async function buildStatusBundle(directory, record, now = Date.now()) {
  if (!statusOnlyFor(record, now).checkedAt) throw new Error('Invalid or stale status record');
  const output = resolve(directory);
  // Create a fresh directory. Never copy the source tree or merge arbitrary
  // files into an existing deployment directory. Incomplete writes fail and
  // the caller must not publish the directory on failure.
  await mkdir(output, { recursive: false });
  for (const name of PUBLIC_FILES.filter((name) => name !== 'status.json')) {
    const file = name === 'styles.css' ? join(source, name) : join(source, 'status-only', name);
    await copyFile(file, join(output, name));
  }
  await writeFile(join(output, 'status.json'), JSON.stringify(record) + '\n', { flag: 'wx' });
  return output;
}

// Prepare an independent Worker project without deploying or installing SDKs.
// Its public asset directory is a strict shell-only allowlist; status.json is
// served from a single KV key, never baked into static assets.
export async function buildWorkerPackage(directory) {
  const output = resolve(directory);
  await mkdir(output, { recursive: false });
  const assets = join(output, 'public');
  await mkdir(assets);
  for (const name of PUBLIC_FILES.filter((name) => name !== 'status.json')) {
    const file = name === 'styles.css' ? join(source, name) : join(source, 'status-only', name);
    await copyFile(file, join(assets, name));
  }
  for (const name of ['worker.mjs', 'collector.mjs', 'status-contract.mjs', 'wrangler.example.jsonc'])
    await copyFile(join(source, 'status-only', name), join(output, name));
  return output;
}

// Pages supports an external-DNS custom subdomain via a CNAME. Keep its
// static assets and read-only API separate from a non-public scheduled Worker.
// Both examples remain disabled and require an approved dedicated KV namespace.
export async function buildPagesPackage(directory) {
  const output = resolve(directory);
  await mkdir(output, { recursive: false });
  const pages = join(output, 'pages');
  const monitor = join(output, 'monitor');
  const assets = join(pages, 'public');
  const functions = join(pages, 'functions');
  const lib = join(pages, 'lib');
  for (const dir of [pages, monitor, assets, functions, lib]) await mkdir(dir);
  for (const name of PUBLIC_FILES.filter((name) => name !== 'status.json')) {
    const file = name === 'styles.css' ? join(source, name) : join(source, 'status-only', name);
    await copyFile(file, join(assets, name));
  }
  await copyFile(join(source, 'status-only', 'pages', '404.html'), join(assets, '404.html'));
  const writeJson = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  await writeJson(join(assets, '_routes.json'), { version: 1, include: ['/status.json'], exclude: [] });
  for (const name of ['worker.mjs', 'collector.mjs', 'status-contract.mjs']) {
    await copyFile(join(source, 'status-only', name), join(lib, name));
    await copyFile(join(source, 'status-only', name), join(monitor, name));
  }
  // Preserve import paths from the source module by placing it under lib/pages.
  await mkdir(join(lib, 'pages'));
  await copyFile(join(source, 'status-only', 'pages', 'read.mjs'), join(lib, 'pages', 'read.mjs'));
  await writeFile(join(functions, 'status.json.js'), "export { onRequest } from '../lib/pages/read.mjs';\n", {
    flag: 'wx',
  });
  await mkdir(join(monitor, 'pages'));
  await copyFile(join(source, 'status-only', 'pages', 'monitor.mjs'), join(monitor, 'pages', 'monitor.mjs'));
  const common = {
    compatibility_date: '2026-12-31',
    kv_namespaces: [{ binding: 'STATUS_KV', id: 'REPLACE_WITH_APPROVED_STATUS_KV_ID' }],
    vars: { MONITOR_ENABLED: 'false' },
  };
  await writeJson(join(pages, 'wrangler.example.json'), {
    name: 'kitabuyetu-status-pages-preview',
    pages_build_output_dir: './public',
    ...common,
  });
  await writeJson(join(monitor, 'wrangler.example.json'), {
    name: 'kitabuyetu-status-monitor-preview',
    main: 'pages/monitor.mjs',
    workers_dev: false,
    preview_urls: false,
    triggers: { crons: [] },
    ...common,
  });
  return output;
}

// Prepare a shared Apache/cPanel host without a paid Worker or a running app.
// Public assets and the private cron producer are intentionally disjoint.
export async function buildCpanelPackage(directory) {
  const output = resolve(directory);
  await mkdir(output, { recursive: false });
  const publicDir = join(output, 'public');
  const privateDir = join(output, 'private');
  await mkdir(publicDir, { mode: 0o755 });
  await mkdir(privateDir, { mode: 0o700 });
  await mkdir(join(privateDir, 'truehost'), { mode: 0o700 });
  for (const name of PUBLIC_FILES.filter((name) => !['status.json', '_headers'].includes(name))) {
    const file = name === 'styles.css' ? join(source, name) : join(source, 'status-only', name);
    await copyFile(file, join(publicDir, name));
  }
  await copyFile(join(source, 'status-only', 'pages', '404.html'), join(publicDir, '404.html'));
  await copyFile(join(source, 'status-only', 'truehost', '.htaccess'), join(publicDir, '.htaccess'));
  for (const name of ['collector.mjs', 'status-contract.mjs']) {
    await copyFile(join(source, 'status-only', name), join(privateDir, name));
  }
  await copyFile(join(source, 'status-only', 'truehost', 'publish.mjs'), join(privateDir, 'truehost', 'publish.mjs'));
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (
    process.argv.length !== 4 ||
    !['--output', '--worker-package', '--pages-package', '--cpanel-package'].includes(process.argv[2]) ||
    !process.argv[3]
  ) {
    throw new Error(
      'Usage: node scripts/ops/independent-status.mjs (--output | --worker-package | --pages-package | --cpanel-package) dist/status-only-unique',
    );
  }
  const output = resolve(process.argv[3]);
  await mkdir(dirname(output), { recursive: true });
  if (process.argv[2] === '--worker-package') {
    await buildWorkerPackage(output);
    console.log('Independent Worker package prepared (disabled, not deployed).');
  } else if (process.argv[2] === '--pages-package') {
    await buildPagesPackage(output);
    console.log('Independent Pages and scheduled Worker packages prepared (disabled, not deployed).');
  } else if (process.argv[2] === '--cpanel-package') {
    await buildCpanelPackage(output);
    console.log('Independent cPanel public and private packages prepared (disabled, not deployed).');
  } else {
    const status = await collectPublicStatus();
    await buildStatusBundle(output, status);
    console.log('Status-only bundle prepared:', status.state);
  }
}
