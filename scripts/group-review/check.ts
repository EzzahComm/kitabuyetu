import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { inbox } from './inbox';
import { sandboxTask, ref } from './sandbox';
import { deliver, verifyEvent } from '../../lib/services/group-envelope';
async function check() {
  const file = mkdtempSync('/tmp/ky-review-') + '/test.db';
  let box = inbox(file);
  const realFetch = global.fetch;
  Object.assign(process.env, {
    KY_GROUP_SIGNING_KEY: randomBytes(32).toString('hex'),
    KY_SANDBOX_SPACE: '555',
    KY_SANDBOX_LIST: '666',
    KY_SANDBOX_TOKEN: 'mock',
    CLICKUP_CUSTOMER_LIST: '666',
    VERCEL_ENV: 'preview',
  });
  await assert.rejects(sandboxTask(box.db), /credentials/);
  process.env.CLICKUP_CUSTOMER_LIST = '777';
  let creates = 0,
    lose = true;
  box.server.listen(0, '127.0.0.1');
  await once(box.server, 'listening');
  const addr = box.server.address();
  assert(addr && typeof addr === 'object');
  const url = 'https://receiver.test/ky/group-review';
  global.fetch = async (input, opts) => {
    const path = String(input);
    if (path === url) {
      const h = opts!.headers as Record<string, string>,
        body = String(opts!.body);
      assert.throws(() => verifyEvent(h['x-ky-time'], '', body));
      assert.throws(() => verifyEvent(h['x-ky-time'], h['x-ky-signature'], body + ' '));
      assert.throws(() => verifyEvent('1000000000000', h['x-ky-signature'], body));
      const response = await realFetch('http://127.0.0.1:' + addr.port + '/ky/group-review', opts);
      if (lose) {
        lose = false;
        throw Error('lost acknowledgement');
      }
      return response;
    }
    if (path.endsWith('/space/555')) return Response.json({ id: '555', private: true, name: 'Kitabu Yetu Sandbox' });
    if (path.endsWith('/list/666'))
      return Response.json({ id: '666', space: { id: '555' }, name: 'Group Review Sandbox' });
    if (path.endsWith('/list/666/task') && opts?.method === 'POST') {
      creates++;
      return Response.json({ id: 'TEST_ONLY' });
    }
    if (path.endsWith('/task/TEST_ONLY'))
      return Response.json({ id: 'TEST_ONLY', list: { id: '666' }, name: '[TEST] KY registration ' + ref });
    throw Error('Unexpected call');
  };
  try {
    const send = async () => deliver(url, { ref, milestone: 'registration', taskId: await sandboxTask(box.db) });
    await assert.rejects(send(), /lost acknowledgement/);
    await Promise.all([send(), send()]);
    await assert.rejects(deliver(url, { ref, milestone: 'registration', taskId: 'other' }));
    assert.equal(creates, 1);
    assert.equal(box.pending().length, 1);
  } finally {
    global.fetch = realFetch;
    box.server.close();
    box.db.close();
  }
  box = inbox(file);
  assert.equal(box.pending().length, 1);
  console.log(JSON.stringify({ file, input: box.pending()[0], creates }));
  box.db.close();
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
