import { reconcile, workflow, version } from './receipts';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { inbox } from './inbox';
import { sandboxRelay } from './relay';
async function main() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const dir = mkdtempSync('/tmp/ky-relay-');
  const key = dir + '/test.pem';
  writeFileSync(key, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  const box = inbox(dir + '/test.db');
  const original = global.fetch;
  try {
    assert.throws(() => sandboxRelay(box.db, 'https://example.org', key));
    const send = sandboxRelay(box.db, 'https://hooks.zapier.com/hooks/catch/1/test/', key);
    const event = { ref: 'b'.repeat(32), milestone: 'retention7', taskId: '1248uf4f1cp' };
    const id = event.ref + ':' + event.milestone;
    const insert = box.db.prepare('INSERT INTO reviews(id,body) VALUES(?,?)');
    let calls = 0;
    let input: unknown;
    global.fetch = async (_url, opts) => {
      calls++;
      const { payload, signature } = JSON.parse(String(opts?.body));
      input = { payload, signature };
      assert.ok(verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64url')));
      assert.ok(!verify(null, Buffer.from(payload + ' '), publicKey, Buffer.from(signature, 'base64url')));
      const { time, ...rest } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      assert.ok(Math.abs(Date.now() - time) < 5000);
      assert.deepEqual(rest, event);
      return Response.json({});
    };
    insert.run('other', JSON.stringify({ ...event, taskId: 'other' }));
    await send();
    assert.equal(calls, 0);
    insert.run(id, JSON.stringify(event));
    assert.deepEqual(await Promise.all([send(), send()]), ['submitted', undefined]);
    await send();
    assert.equal(calls, 1);
    assert.equal(box.pending().length, 2);
    const result = {
      id: 'synthetic',
      status: 'finished',
      output: { ...event, action: 'review', key: id, send: false, contact: 'hold', verified: false },
    };
    assert.throws(() => box.confirm(result));
    result.output.verified = true;
    const live = {
      ...result,
      kind: 'live',
      workflow_id: workflow,
      workflow_version_id: version,
      trigger_id: 'test',
      input,
    };
    const check = (list: unknown[], detail: unknown = live) =>
      reconcile(box, async (tool) => (tool === 'list_workflow_runs' ? list : detail));
    assert.equal(await check([live, live]), 0);
    assert.equal(await check([{ ...live, kind: 'draft' }]), 0);
    assert.equal(await check([live], { ...live, workflow_id: 'untrusted' }), 0);
    assert.equal(await check([live], { ...live, workflow_version_id: 'stale' }), 0);
    assert.equal(await check([live], { ...live, output: { ...live.output, send: true } }), 0);
    assert.equal(await check([live], { ...live, input: { payload: 'other', signature: 'other' } }), 0);
    const replay = { ...live, id: 'second' };
    const pair = (output: unknown) =>
      reconcile(box, async (tool, args) =>
        tool === 'list_workflow_runs' ? [live, replay] : args.run === live.id ? live : { ...replay, output },
      );
    assert.equal(await pair(live.output), 0);
    assert.equal(await pair({ ...live.output, verified: false, duplicate: true, send: true }), 0);
    assert.equal(await pair({ ...live.output, verified: false, duplicate: true }), 1);
    assert.equal(await check([live]), 0);
    assert.equal(box.pending().length, 1);
    console.log('PASS fixture isolation, Ed25519, tamper rejection, concurrent delivery and verified receipt');
  } finally {
    global.fetch = original;
    box.db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
