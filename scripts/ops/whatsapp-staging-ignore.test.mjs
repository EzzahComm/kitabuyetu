import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('./whatsapp-staging-ignore.sh', import.meta.url));
test('skip only unrelated site or archive edits on WhatsApp staging', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'kitabu-staging-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  git('commit', '-qm', 'base', '--allow-empty');
  const head = () => git('rev-parse', 'HEAD');
  const stage = 'prj_tbYirC3teytAysYQkHHlbYo6zGKZ';
  const probe = (base, project = stage) =>
    spawnSync('sh', [script], {
      cwd,
      env: { ...process.env, VERCEL_PROJECT_ID: project, VERCEL_GIT_PREVIOUS_SHA: base },
    }).status;
  assert.equal(probe(head()), 1);
  assert.equal(probe('deadbeef'), 1);
  assert.equal(probe(''), 1);
  const base = head();
  const commit = (path) => {
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    writeFileSync(join(cwd, path), 'change');
    git('add', '.');
    git('commit', '-qm', 'change');
  };
  commit('sites/subira/content.ts');
  commit('docs/archive/phase.md');
  assert.equal(probe(base), 0);
  assert.equal(probe(base, 'main-project'), 1);
  commit('lib/auth/session.ts');
  assert.equal(probe(base), 1);
});
