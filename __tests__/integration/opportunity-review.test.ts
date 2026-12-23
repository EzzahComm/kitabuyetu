import { publicNotices } from '@/lib/services/opportunity-review';
import { GET as sources, POST as save } from '@/app/api/admin/ecosystem/opportunities/sources/route';
import { GET as queue, POST as write } from '@/app/api/admin/ecosystem/opportunities/imports/route';
import { GET as publicOffers } from '@/app/api/v1/ecosystem/opportunities/route';
import { rawQuery } from './helpers/db';
import { createTestGroup } from './helpers/fixtures';
import { backofficeHeaders, buildRequest } from './helpers/request';
import type { Source, ReviewPage } from '@/lib/opportunity-review';

const root = '/api/admin/ecosystem/opportunities';
const details = {
  name: 'Example issuer',
  kind: 'manual',
  endpoint: null,
  notice_base: 'https://ngo.example/calls/',
  application_base: 'https://portal.example/ngo',
  permission_note: 'Written permission from the issuer',
  enabled: true,
};
const notice = {
  kind: 'grant',
  title: 'Nutrition grant',
  issuer: 'Example foundation',
  location: 'Bungoma',
  audience: 'Registered CBOs',
  kenya_evidence: 'Organisations registered in Kenya may apply.',
  notice_url: 'https://ngo.example/calls/123',
  application_url: 'https://portal.example/ngo/123',
  summary: 'Funds equipment for community groups.',
  closes_at: '2099-05-03T16:00:00+03:00',
};
let headers: Record<string, string>;
let actor: string;
const sourcePost = (body: unknown) => save(buildRequest(root + '/sources', { headers, method: 'POST', body }));
const post = (body: unknown) => write(buildRequest(root + '/imports', { headers, method: 'POST', body }));
async function list(filter = ''): Promise<ReviewPage> {
  const res = await queue(buildRequest(root + '/imports' + filter, { headers }));
  expect(res.status).toBe(200);
  return (await res.json()).data;
}
async function source() {
  const res = await sourcePost({ source: details });
  expect(res.status).toBe(201);
  return (await res.json()).data as Source;
}
async function stage(overrides: Partial<typeof notice> = {}) {
  const s = await source();
  const payload = {
    action: 'stage',
    source_id: s.id,
    source_version: s.version,
    external_id: '123',
    notice: { ...notice, ...overrides },
  };
  const res = await post(payload);
  expect(res.status).toBe(201);
  const ref = { ...(await res.json()).data, source_version: s.version };
  return { s, payload, ref };
}
const clean = () => rawQuery('TRUNCATE private.opportunity_sources CASCADE');
beforeAll(async () => {
  actor = (await createTestGroup('chairperson')).officerId;
  headers = backofficeHeaders({ userId: actor, platformRole: 'super_admin' });
});
beforeEach(async () => {
  await clean();
});
afterAll(async () => {
  await clean();
});

it('refuses tenant and support access before reading or writing a queue or source', async () => {
  for (const h of [{}, backofficeHeaders({ userId: actor, platformRole: 'support' })]) {
    for (const handler of [sources, queue, write, save])
      expect((await handler(buildRequest(root, { headers: h }))).status).toBe(403);
  }
});
it('defaults sources to paused, requires permission and enforces optimistic source updates', async () => {
  const disabled = { ...details, enabled: undefined, permission_note: '' };
  const res = await sourcePost({ source: disabled });
  const { data: s } = await res.json();
  expect(s.enabled).toBe(false);
  expect(
    (await post({ action: 'stage', source_id: s.id, source_version: s.version, external_id: '123', notice })).status,
  ).toBe(422);
  const current = { id: s.id, version: s.version };
  expect((await sourcePost({ source: { ...details, permission_note: '' }, current })).status).toBe(400);
  expect((await sourcePost({ source: details, current })).status).toBe(200);
  expect((await sourcePost({ source: details, current })).status).toBe(409);
  expect((await (await sources(buildRequest(root + '/sources', { headers }))).json()).data).toHaveLength(1);
});
it('deduplicates by reference and canonical notice, rejects forged state, and approves once under contention', async () => {
  const { payload, ref } = await stage();
  expect((await post(payload)).status).toBe(409);
  expect(
    (
      await post({
        ...payload,
        external_id: 'abc',
        notice: { ...notice, notice_url: notice.notice_url + '?utm_source=mail#apply' },
      })
    ).status,
  ).toBe(409);
  expect((await post({ ...payload, state: 'approved' })).status).toBe(400);
  expect((await post({ action: 'approve', ...ref })).status).toBe(400);
  const approve = () => post({ action: 'approve', ...ref, verified: true });
  expect((await Promise.all([approve(), approve()])).map((r) => r.status).sort()).toEqual([200, 409]);
  const { items } = await list('?status=approved&search=bungoma&source=' + payload.source_id);
  expect(items).toHaveLength(1);
  expect(await publicNotices('grant')).toEqual([]);
  expect(items[0].history.map((h) => h.action)).toEqual(['approved', 'staged']);
  expect(items[0].closes_at).toBe('2099-05-03T13:00:00.000Z');
  expect((await list('?status=pending_review')).items).toHaveLength(0);
  const pub = await publicOffers(buildRequest('/api/v1/ecosystem/opportunities'));
  expect(JSON.stringify(await pub.json())).not.toContain(notice.notice_url);
  expect(await rawQuery('SELECT id FROM ecosystem_opportunities WHERE id=$1', [ref.id])).toHaveLength(0);
});
it('blocks suspicious jobs, requires evidence on revision, and records rejection and reopening', async () => {
  const { ref } = await stage({
    kind: 'job',
    summary: 'Pay an application fee via M-Pesa',
    application_url: 'https://portal.example/ngo-fake/123',
  });
  expect((await list()).items[0]).toMatchObject({ status: 'blocked', kind: 'job' });
  expect((await post({ action: 'approve', ...ref, verified: true })).status).toBe(422);
  expect(
    (await post({ action: 'revise', ...ref, notice: { ...notice, kenya_evidence: 'East Africa', closes_at: null } }))
      .status,
  ).toBe(200);
  expect((await list()).items[0].status).toBe('needs_evidence');
  expect((await post({ action: 'approve', ...ref, version: 2, verified: true })).status).toBe(422);
  expect((await post({ action: 'reject', ...ref, version: 2, reason: ' ' })).status).toBe(400);
  expect((await post({ action: 'reject', ...ref, version: 2, reason: 'Missing deadline' })).status).toBe(200);
  expect((await post({ action: 'revise', ...ref, version: 3, notice })).status).toBe(409);
  expect((await post({ action: 'reopen', ...ref, version: 3, reason: 'New evidence' })).status).toBe(200);
  expect((await post({ action: 'revise', ...ref, version: 4, notice })).status).toBe(200);
  const row = (await list()).items[0];
  expect(row.status).toBe('pending_review');
  expect(row.history[2].reason).toBe('Missing deadline');
});
it('invalidates approval when the source changes, including after reactivation', async () => {
  const { s, ref } = await stage();
  expect((await post({ ...ref, action: 'approve', verified: true })).status).toBe(200);
  for (const version of [1, 2]) {
    expect(
      (await sourcePost({ source: { ...details, enabled: version === 2 }, current: { id: s.id, version } })).status,
    ).toBe(200);
    expect((await list()).items[0].status).toBe('needs_evidence');
  }
  expect((await post({ ...ref, action: 'approve', version: 2, verified: true })).status).toBe(409);
  expect((await post({ ...ref, action: 'approve', version: 2, source_version: 3, verified: true })).status).toBe(422);
  expect((await post({ ...ref, action: 'revise', version: 2, source_version: 3, notice })).status).toBe(200);
  expect((await list()).items[0].status).toBe('pending_review');
});
it('refuses approval after the deadline even when the admin opened the listing earlier', async () => {
  const { ref } = await stage();
  await rawQuery('UPDATE private.opportunity_imports SET closes_at=now() WHERE id=$1', [ref.id]);
  expect((await post({ ...ref, action: 'approve', verified: true })).status).toBe(422);
  expect((await list('?status=expired')).items[0].history).toHaveLength(1);
});

it.each(['job', 'grant'] as const)(
  'only publishes the specified %s revision and withdraws it on reopening',
  async (kind) => {
    const { ref } = await stage({ kind });
    const approval = { action: 'approve', ...ref, verified: true };
    expect((await post({ ...approval, publication: { permissionConfirmed: false } })).status).toBe(400);
    const result = await post({ ...approval, publication: { permissionConfirmed: true } });
    expect(result.status).toBe(200);
    const [row] = await publicNotices(kind, ref.id);
    expect(row.notice_url).toBe(notice.notice_url);
    expect(row).not.toHaveProperty('kenya_evidence');
    expect(row).not.toHaveProperty('history');
    expect(await publicNotices(kind === 'grant' ? 'job' : 'grant', ref.id)).toEqual([]);
    expect((await list()).items[0].published).toBe(true);
    const { data } = await result.json();
    expect((await post({ ...ref, version: data.version, action: 'reopen', reason: 'Correction' })).status).toBe(200);
    expect(await publicNotices(kind, ref.id)).toEqual([]);
  },
);
