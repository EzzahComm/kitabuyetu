import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

test('shared project filters default to building', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'project-diff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  const root = 'scripts/ops/vercel-ignore.sh';
  const site = 'sites/rotary/check-changes.sh';
  const ids = [
    'prj_nPuciumAJv8M4Xjko4QXQoeraUqK',
    'prj_QMY9yiFikWgFJxsUz6kOEutfDciw',
    'prj_tbYirC3teytAysYQkHHlbYo6zGKZ',
    'prj_VJnrBP4FKhG8c1EElZO7SaOzKjDn',
  ];
  for (const p of [root, site]) {
    mkdirSync(join(cwd, dirname(p)), { recursive: true });
    copyFileSync(new URL('../../' + p, import.meta.url), join(cwd, p));
  }
  const commit = () => {
    git('add', '.');
    git('commit', '--allow-empty', '-qm', 'test');
    return git('rev-parse', 'HEAD');
  };
  const base = commit();
  const run = (id, prev, force = '0') =>
    spawnSync('sh', [id === ids[3] ? 'check-changes.sh' : root], {
      cwd: id === ids[3] ? join(cwd, 'sites/rotary') : cwd,
      env: { ...process.env, VERCEL_PROJECT_ID: id, VERCEL_GIT_PREVIOUS_SHA: prev, FORCE_BUILD: force },
    }).status;
  for (const id of ids) for (const ref of ['', base, 'deadbeef', '0'.repeat(40)]) assert.equal(run(id, ref), 1);
  let prev = commit();
  for (const id of ids) assert.equal(run(id, base), 1);
  for (const [path, main, rotary] of [
    ['sites/rotary/img', 0, 1],
    ['sites/subira/img', 0, 0],
    ['sites/jessy-trends/index.html', 0, 0],
    ['app/api/change', 1, 0],
    ['package-lock.json', 1, 1],
    ['supabase/migrations/change.sql', 1, 1],
    ['other', 1, 1],
  ]) {
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    writeFileSync(join(cwd, path), 'updated');
    const next = commit();
    for (const id of ids) {
      assert.equal(run(id, prev), id === ids[3] ? rotary : main, path + id);
      assert.equal(run(id, prev, '1'), 1);
      assert.equal(run('unknown', prev), 1);
    }
    prev = next;
  }
  for (const id of ids) assert.equal(run(id, base), 1);
});
