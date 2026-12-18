import { deliver } from '@/scripts/ops/finance-notices';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/admin/approvals/route';
import { pool } from '@/lib/db';
import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';

const req = (id: string, body?: object, aud = 'backoffice') =>
  new NextRequest('http://localhost/api/admin/approvals', {
    headers: { 'x-user-id': id, 'x-aud': aud, 'x-platform-role': 'super_admin' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
let maker: string, checker: string;
beforeAll(async () => {
  await resetDatabase();
  maker = (await createTestGroup()).officerId;
  checker = (await createTestGroup()).officerId;
  await pool.query("UPDATE members SET platform_role='super_admin' WHERE id IN ($1,$2)", [maker, checker]);
});
afterAll(async () => {
  await resetDatabase();
});
test('disabled, tenant and unassigned access fail closed', async () => {
  delete process.env.FINANCE_REVIEW_PILOT;
  expect((await GET(req(maker))).status).toBe(404);
  process.env.FINANCE_REVIEW_PILOT = 'enabled';
  expect((await GET(req(maker, undefined, 'tenant'))).status).toBe(403);
  expect((await GET(req(maker))).status).toBe(403);
  const rights = await pool.query(
    "SELECT has_schema_privilege('app_tenant','finance_reviews','USAGE') AS allowed WHERE to_regrole('app_tenant') IS NOT NULL",
  );
  expect(rights.rows[0]?.allowed).toBeFalsy();
});
test('independent decisions, immutable evidence, stale scope and conflicting retries', async () => {
  process.env.FINANCE_REVIEW_PILOT = 'enabled';
  for (const batch of ['A', 'B']) {
    process.env['FIN_20261216_01_' + batch + '_MAKER'] = maker;
    process.env['FIN_20261216_01_' + batch + '_REVIEWER'] = checker;
  }
  const list = async () => (await (await GET(req(maker))).json()).data;
  const [a, b] = await list();
  const send = async (id: string, action: string, batch = a, scope = batch.scope) =>
    (await POST(req(id, { requestId: batch.requestId, batch: batch.batch, scope, action, reference: 'TEST-01' })))
      .status;
  expect(await send(checker, 'approve')).toBe(409);
  expect(await send(maker, 'submit', a, b.scope)).toBe(409);
  expect(await send(maker, 'submit')).toBe(200);
  expect(await send(maker, 'submit')).toBe(200);
  expect(await send(maker, 'approve')).toBe(409);
  expect(await Promise.all([send(checker, 'approve'), send(checker, 'reject')])).toEqual(
    expect.arrayContaining([200, 409]),
  );
  expect((await list())[0].history).toHaveLength(2);
  expect((await list())[1].history).toHaveLength(0);
  expect(await send(maker, 'submit', b)).toBe(200);
  process.env.FIN_20261216_01_B_MAKER = checker;
  process.env.FIN_20261216_01_B_REVIEWER = maker;
  expect((await list())[1].status).toBe('Scope changed');
  expect(await send(maker, 'approve', b)).toBe(409);
  await expect(pool.query("DELETE FROM finance_reviews.events WHERE batch='A'")).rejects.toThrow('immutable');
});

const relay = createRequire(__filename)('../../scripts/ops/finance/relay.cjs');

test('signed delivery retries, redaction, suppression and escalation', async () => {
  const db = await pool.connect();
  const secret = 'synthetic-finance-test-only'.repeat(2);
  const url = 'https://example.invalid/finance/notices';
  const original = global.fetch;
  const notices: string[] = [];
  const context = new Map();
  let fail = true;
  process.env.FINANCE_NOTICE_SECRET = secret;
  process.env.FINANCE_ZAPIER_HOOK = 'https://hooks.zapier.com/hooks/catch/0/mock/';
  global.fetch = async (dest, options) => {
    const body = JSON.parse(String(options?.body));
    if (dest === url) {
      expect(await relay({ ...body, payload: body.payload + ' ' }, context)).toBe(401);
      expect(await relay({ ...body, timestamp: 0 }, context)).toBe(401);
      const status = await relay(body, context);
      if (status === 204) expect(await relay(body, context)).toBe(204);
      return new Response(null, { status });
    }
    if (fail) return new Response(null, { status: 503 });
    expect(Object.keys(body).sort()).toEqual(['batch', 'eventId', 'kind', 'requestId']);
    notices.push(body.kind);
    return new Response(null, { status: 200 });
  };
  try {
    await db.query('BEGIN');
    await db.query('TRUNCATE finance_reviews.events CASCADE');
    const seed = async (batch: string, hours: number, action = 'submit') =>
      db.query(
        `INSERT INTO finance_reviews.events(request_id,batch,scope_hash,action,actor,evidence_ref,recorded_at)
 VALUES ('FIN-20261216-01',$1,repeat('a',64),$2,$3,'PRIVATE',now()-$4*interval '1 hour')`,
        [batch, action, action === 'submit' ? maker : checker, hours],
      );
    await seed('A', 25);
    await seed('B', 49);
    await expect(deliver(db, url, secret)).rejects.toThrow('incomplete');
    fail = false;
    await deliver(db, url, secret);
    await deliver(db, url, secret);
    expect(notices.sort()).toEqual(['escalation', 'reminder']);
    await db.query('DELETE FROM finance_reviews.deliveries');
    await seed('A', 0, 'reject');
    await seed('B', 0, 'approve');
    context.clear();
    await deliver(db, url, secret);
    expect(notices.sort()).toEqual(['approve', 'escalation', 'reject', 'reminder']);
  } finally {
    global.fetch = original;
    await db.query('ROLLBACK');
    db.release();
  }
});
