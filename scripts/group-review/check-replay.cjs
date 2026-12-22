// Execute the actual Zap template with local, isolated action adapters.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { readFileSync, mkdtempSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');
const { runInNewContext } = require('node:vm');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const src = readFileSync(__dirname + '/workflow.ts.template', 'utf8').replace(
  'REPLACE_WITH_SANDBOX_SPKI_DER_BASE64',
  publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
);
const js = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const path = mkdtempSync('/tmp/ky-claims-') + '/test.db';
const ref = 'b'.repeat(32),
  taskId = '1248uf4f1cp',
  milestone = 'retention7';
let reads = 0,
  claims = 0,
  invalid = false;
function load() {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY,n INTEGER)');
  const sdk = {
    async runAction(a) {
      if (a.appKey === 'StorageCLIAPI') {
        assert.equal(a.actionKey, 'increment_value');
        assert.equal(a.inputs.amount, 1);
        claims++;
        if (invalid) return { data: [{}] };
        const row = db
          .prepare('INSERT INTO claims VALUES(?,1) ON CONFLICT(id) DO UPDATE SET n=n+1 RETURNING n AS value')
          .get(a.inputs.key);
        return { data: [row] };
      }
      assert.equal(a.actionKey, 'findTaskById');
      assert.equal(a.inputs.task_id, taskId);
      reads++;
      return {
        data: [
          {
            id: taskId,
            list: { id: '1200970000022402' },
            space: { id: '1200970000006914' },
            name: '[TEST] KY retention7 ' + ref,
          },
        ],
      };
    },
  };
  const modules = {
    '@zapier/zapier-durable': { defineDurable: (x) => x },
    '@zapier/zapier-sdk': { createZapierSdk: () => sdk },
    zod: require('zod'),
    'node:crypto': crypto,
  };
  const out = {};
  runInNewContext(js, { require: (k) => modules[k], exports: out, Buffer });
  return { run: (input) => out.default.run({ step: async (_, f) => f() }, input), close: () => db.close() };
}
function packet(time = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ ref, milestone, taskId, time })).toString('base64url');
  return { payload, signature: crypto.sign(null, Buffer.from(payload), privateKey).toString('base64url') };
}
async function test() {
  const a = load(),
    b = load(),
    input = packet();
  assert.equal((await a.run({ ...input, payload: input.payload + 'A' })).verified, false);
  assert.equal((await a.run(packet(Date.now() - 360000))).verified, false);
  assert.equal(claims, 0);
  invalid = true;
  await assert.rejects(a.run(input), /Invalid reservation/);
  invalid = false;
  const results = await Promise.all([a.run(input), b.run(input), a.run(packet(Date.now() - 1000))]);
  assert.equal(results.filter((x) => x.verified).length, 1);
  assert.equal(results.filter((x) => x.duplicate).length, 2);
  assert.ok(results.every((x) => x.send === false && x.contact === 'hold'));
  a.close();
  b.close();
  const c = load();
  assert.equal((await c.run(input)).duplicate, true);
  c.close();
  assert.equal(reads, 1);
  console.log(
    'PASS one lookup across 4 deliveries, including restart and re-signing. Tampered, expired and malformed claims held.',
  );
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
