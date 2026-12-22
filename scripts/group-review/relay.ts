import { fingerprint } from './receipts';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

// The sandbox Zap pins the public key and checks this one synthetic fixture.
export function sandboxRelay(db: DatabaseSync, hook: string, keyFile: string) {
  if (
    process.env.VERCEL_ENV === 'production' ||
    !/^https:\/\/hooks\.zapier\.com\/hooks\/catch\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/.test(hook)
  )
    throw Error('Sandbox catch URL required');
  const key = createPrivateKey(readFileSync(keyFile));
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected Ed25519 sandbox key');
  db.exec('CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, state TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS proofs(id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL)');
  const ref = 'b'.repeat(32),
    milestone = 'retention7',
    taskId = '1248uf4f1cp';
  const id = ref + ':' + milestone;
  const body = JSON.stringify({ ref, milestone, taskId });
  return async function dispatch() {
    // Reserve before POST. Timeouts and interrupted writes need reconciliation, never blind retries.
    const claim = db
      .prepare(
        "INSERT INTO attempts SELECT id,'reserved' FROM reviews WHERE id=? AND body=? AND run IS NULL ON CONFLICT(id) DO NOTHING",
      )
      .run(id, body);
    if (!claim.changes) return;
    let state = 'uncertain';
    try {
      const payload = Buffer.from(JSON.stringify({ ref, milestone, taskId, time: Date.now() })).toString('base64url');
      const signature = sign(null, Buffer.from(payload), key).toString('base64url');
      db.prepare('INSERT INTO proofs(id,hash) VALUES(?,?)').run(id, fingerprint(payload, signature));
      const result = await fetch(hook, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, signature }),
      });
      if (result.ok) state = 'submitted';
      else console.error('Sandbox hook HTTP', result.status);
    } catch {
      console.error('Sandbox delivery uncertain');
    }
    db.prepare('UPDATE attempts SET state=? WHERE id=?').run(state, id);
    return state;
  };
}
