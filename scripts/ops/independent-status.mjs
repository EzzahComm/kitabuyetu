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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || !['--output', '--worker-package'].includes(process.argv[2]) || !process.argv[3]) {
    throw new Error(
      'Usage: node scripts/ops/independent-status.mjs (--output | --worker-package) dist/status-only-unique',
    );
  }
  const output = resolve(process.argv[3]);
  await mkdir(dirname(output), { recursive: true });
  if (process.argv[2] === '--worker-package') {
    await buildWorkerPackage(output);
    console.log('Independent Worker package prepared (disabled, not deployed).');
  } else {
    const status = await collectPublicStatus();
    await buildStatusBundle(output, status);
    console.log('Status-only bundle prepared:', status.state);
  }
}
