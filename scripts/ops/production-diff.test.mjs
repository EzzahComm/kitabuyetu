import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { docsOnly } from './production-diff.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'ky-diff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  mkdirSync(join(cwd, 'docs'));
  const commit = (name) => {
    writeFileSync(join(cwd, name), 'test');
    git('add', '.');
    git('-c', 'user.name=CI', '-c', 'user.email=ci@example.invalid', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const base = commit('app.js');
  const env = {
    VERCEL_PROJECT_ID: 'project',
    VERCEL_ORG_ID: 'team',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: commit('docs/notes.md'),
  };
  const d = {
    id: 'prod',
    projectId: 'project',
    target: 'production',
    readyState: 'READY',
    meta: { githubOrg: 'EzzahComm', githubRepo: 'kitabuyetu', githubCommitRef: 'main', githubCommitSha: base },
  };
  const check = (respond = () => d) => docsOnly(env, async (url) => ({ ok: true, json: () => respond(url) }), cwd);
  return { env, d, check, commit, git };
}

test('only verified documentation changes skip, including consecutive pushes', async (t) => {
  const { check, env, commit } = fixture(t);
  const hosts = [];
  assert.equal(
    await check((url) => {
      hosts.push(new URL(url).pathname.split('/').pop());
      return null;
    }),
    false,
  );
  assert.deepEqual(hosts.sort(), ['kitabuyetu.co.ke', 'www.kitabuyetu.co.ke']);
  assert.equal(await check(), true);
  env.GITHUB_SHA = commit('README.md');
  assert.equal(await check(), true);
  env.GITHUB_RUN_ATTEMPT = '2';
  assert.equal(await check(), false);
  env.GITHUB_RUN_ATTEMPT = '1';
  env.FORCE_BUILD = '1';
  assert.equal(await check(), false);
});
test('mixed diffs and an unpromoted runtime change followed by docs build', async (t) => {
  const { check, env, commit } = fixture(t);
  env.GITHUB_SHA = commit('runtime.js');
  assert.equal(await check(), false);
  env.GITHUB_SHA = commit('docs/later.md');
  assert.equal(await check(), false);
});
test('renaming runtime files into docs still builds', async (t) => {
  const { git, check, env, commit } = fixture(t);
  git('mv', 'app.js', 'docs/app.md');
  env.GITHUB_SHA = commit('docs/later.md');
  assert.equal(await check(), false);
});
test('unknown or mismatched deployments and history default to building', async (t) => {
  const { env, d, check } = fixture(t);
  for (const patch of [
    { projectId: 'other' },
    { target: 'preview' },
    { readyState: 'ERROR' },
    { aliasError: {} },
    { meta: null },
    ...['f'.repeat(40), env.GITHUB_SHA, 'bad'].map((githubCommitSha) => ({ meta: { ...d.meta, githubCommitSha } })),
  ])
    assert.equal(await check(() => ({ ...d, ...patch })), false);
  assert.equal(await check((url) => (url.includes('www.') ? { ...d, id: 'other' } : d)), false);
  assert.equal(
    await check(() => {
      throw Error('timeout');
    }),
    false,
  );
  env.GITHUB_SHA = d.meta.githubCommitSha;
  assert.equal(await check(), false);
});
