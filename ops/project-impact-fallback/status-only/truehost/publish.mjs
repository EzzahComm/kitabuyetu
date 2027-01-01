import { chmod, lstat, mkdtemp, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectPublicStatus } from '../collector.mjs';
import { statusOnlyFor } from '../status-contract.mjs';

export const STATIC_FILES = ['index.html', 'styles.css', 'status.mjs', 'status-contract.mjs', '404.html', '.htaccess'];
const outputFile = 'status.json';
const within = (parent, path) => {
  const rel = relative(parent, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('../'));
};

// Certificate verification is the sole nested public path. Even provider
// files must be owner-controlled regular files, never local link targets.
async function validateTlsDirectory(path, uid) {
  const directory = await lstat(path);
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== uid || directory.mode & 0o022) {
    throw new Error('Unsafe certificate verification directory');
  }
  const children = await readdir(path, { withFileTypes: true });
  if (children.length > 2) throw new Error('Unexpected certificate verification paths');
  for (const entry of children) {
    const pattern =
      entry.name === 'acme-challenge'
        ? /^[A-Za-z0-9_-]{1,128}$/
        : entry.name === 'pki-validation'
          ? /^[A-Za-z0-9_-]{1,128}\.txt$/
          : null;
    if (!pattern || !entry.isDirectory() || entry.isSymbolicLink()) {
      throw new Error('Unexpected certificate verification paths');
    }
    const folder = join(path, entry.name);
    const folderInfo = await lstat(folder);
    if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || folderInfo.uid !== uid || folderInfo.mode & 0o022) {
      throw new Error('Unsafe certificate verification directory');
    }
    const tokens = await readdir(folder, { withFileTypes: true });
    if (tokens.length > 32) throw new Error('Too many certificate verification files');
    for (const token of tokens) {
      if (!pattern.test(token.name) || !token.isFile() || token.isSymbolicLink()) {
        throw new Error('Unexpected certificate verification file');
      }
      const info = await lstat(join(folder, token.name));
      if (
        !info.isFile() ||
        info.isSymbolicLink() ||
        info.nlink !== 1 ||
        info.uid !== uid ||
        info.mode & 0o022 ||
        info.size > 8192
      ) {
        throw new Error('Unsafe certificate verification file');
      }
    }
  }
}

async function dedicatedRoot(dir) {
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || info.mode & 0o022 || info.uid !== process.getuid?.()) {
    throw new Error('Expected a dedicated, non-symlink, owner-writable status directory');
  }
  const root = await realpath(dir);
  if (root !== resolve(dir)) throw new Error('Status directory must use its canonical path');
  const entries = await readdir(root, { withFileTypes: true });
  const allowed = new Set([...STATIC_FILES, outputFile, '.well-known']);
  for (const entry of entries) {
    if (!allowed.has(entry.name) || entry.isSymbolicLink()) throw new Error('Unexpected file in status root');
    if (entry.name === '.well-known') {
      await validateTlsDirectory(join(root, entry.name), info.uid);
    } else {
      const file = await lstat(join(root, entry.name));
      if (
        !entry.isFile() ||
        !file.isFile() ||
        file.isSymbolicLink() ||
        file.nlink !== 1 ||
        file.uid !== info.uid ||
        file.mode & 0o022
      ) {
        throw new Error('Unsafe file type or ownership in status root');
      }
    }
  }
  for (const name of STATIC_FILES) {
    if (!entries.some((entry) => entry.name === name && entry.isFile())) {
      throw new Error('Status shell not installed');
    }
  }
  return root;
}

// Run only from a private directory on the same filesystem as the dedicated
// webroot. The cron command must be serialized with flock. A failed or missed
// write leaves the previous sanitized record, which the browser expires.
export async function publishStatusFile({
  publicDir,
  privateDir,
  enabled = false,
  collect = collectPublicStatus,
  now = Date.now,
}) {
  if (enabled !== true) return { updated: false, reason: 'disabled' };
  if (!process.getuid || process.getuid() === 0) throw new Error('Run as the unprivileged hosting account owner');
  const root = await dedicatedRoot(publicDir);
  const privatePath = await realpath(privateDir);
  const privateInfo = await stat(privatePath);
  if (
    privatePath !== resolve(privateDir) ||
    privateInfo.uid !== process.getuid() ||
    within(root, privatePath) ||
    within(privatePath, root) ||
    !privateInfo.isDirectory() ||
    privateInfo.mode & 0o077 ||
    (await stat(root)).dev !== privateInfo.dev
  ) {
    throw new Error('Use a separate owner-only private directory on the same filesystem');
  }
  const record = await collect();
  if (!statusOnlyFor(record, now()).checkedAt) throw new Error('Invalid public status observation');
  const body = JSON.stringify(record) + '\n';
  if (Buffer.byteLength(body) > 4096) throw new Error('Invalid public status size');
  // Recheck before publishing; never expose temporary files in the webroot.
  if ((await dedicatedRoot(publicDir)) !== root) throw new Error('Status root changed');
  const tmp = await mkdtemp(join(privatePath, '.status-write-'));
  try {
    const tmpFile = join(tmp, outputFile);
    await writeFile(tmpFile, body, { flag: 'wx', mode: 0o644 });
    await chmod(tmpFile, 0o644);
    // Private staging and public root must be on the same filesystem.
    await rename(tmpFile, join(root, outputFile));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return { updated: true, state: record.state };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] !== '--public-dir' || !isAbsolute(process.argv[3])) {
    throw new Error('Usage: node publish.mjs --public-dir /absolute/dedicated/status-webroot');
  }
  try {
    const result = await publishStatusFile({
      publicDir: process.argv[3],
      privateDir: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
      enabled: process.env.MONITOR_ENABLED === 'true',
    });
    console.log(result.updated ? 'Published public status: ' + result.state : 'Status monitor disabled');
  } catch {
    // No paths, raw responses or connection details in shared-host cron logs.
    console.error('Status publication stopped; last observation will expire.');
    process.exitCode = 1;
  }
}
