import { GET, PATCH } from '@/app/api/v1/settings/workspace/route';
import { __resetSubscriptionCache } from '@/lib/auth/subscription-gate';
import { authHeaders, buildRequest } from './helpers/request';
import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

const route = '/api/v1/settings/workspace';
type Group = Awaited<ReturnType<typeof createTestGroup>>;
function request(group: Group, body?: unknown, role = 'chairperson') {
  const headers = authHeaders({ userId: group.officerId, groupId: group.groupId, role });
  return buildRequest(route, { headers, body, method: body === undefined ? 'GET' : 'PATCH' });
}
async function rollout(groups: Group[]) {
  await rawQuery(
    `INSERT INTO feature_flags (key,name,description,enabled,rollout_pct,applies_to,conditions)
    VALUES ('workspace_templates','Workspace templates','Integration test',$1,100,'group',$2)
    ON CONFLICT (key) DO UPDATE SET enabled=EXCLUDED.enabled,conditions=EXCLUDED.conditions`,
    [groups.length > 0, JSON.stringify({ group_ids: groups.map((g) => g.groupId) })],
  );
}
async function modules(group: Group) {
  return (await rawQuery('SELECT workspace_modules FROM groups WHERE id=$1', [group.groupId]))[0].workspace_modules;
}
beforeEach(async () => {
  await resetDatabase();
  __resetSubscriptionCache();
});
afterEach(async () => {
  await rollout([]);
});

it('pins terminology to the selected group, keeps explicit additions and records one policy per change', async () => {
  const a = await createTestGroup('chairperson');
  const b = await createTestGroup('chairperson');
  await rawQuery("UPDATE groups SET workspace_modules=ARRAY['welfare'] WHERE id=$1", [a.groupId]);
  await rollout([a]);
  const change = { templateId: 'rotary-club@1', additions: ['projects'] };
  expect((await PATCH(request(b, change))).status).toBe(403);
  expect((await PATCH(request(a, change))).status).toBe(200);
  expect((await PATCH(request(a, change))).status).toBe(200);
  expect(await modules(a)).toEqual(['welfare', 'projects']);
  expect((await (await GET(request(a))).json()).data).toEqual({ enabled: true, templateId: 'rotary-club@1' });
  expect((await (await GET(request(b))).json()).data).toEqual({ enabled: false, templateId: null });

  await rollout([b]);
  expect((await (await GET(request(a))).json()).data.templateId).toBeNull();
  expect((await (await GET(request(b))).json()).data.templateId).toBeNull();
  await rollout([a, b]);
  expect((await PATCH(request(a, { templateId: null }))).status).toBe(200);
  expect((await (await GET(request(a))).json()).data.templateId).toBeNull();
  expect(await modules(a)).toEqual(['welfare', 'projects']);
  const history = await rawQuery(
    "SELECT version,is_active FROM policies WHERE domain='workspace' AND group_id=$1 ORDER BY version",
    [a.groupId],
  );
  expect(history).toEqual([
    { version: 1, is_active: false },
    { version: 2, is_active: true },
  ]);
  const actions = await rawQuery(
    "SELECT action FROM audit_logs WHERE group_id=$1 AND action='policy.workspace.template.create'",
    [a.groupId],
  );
  expect(actions).toHaveLength(2);
});

it('keeps full workspaces full and supports original module-only updates outside the pilot', async () => {
  const g = await createTestGroup('chairperson');
  expect((await PATCH(request(g, { templateId: 'vsla@1' }))).status).toBe(403);
  await rollout([g]);
  expect((await PATCH(request(g, { templateId: 'vsla@1' }))).status).toBe(200);
  expect(await modules(g)).toBeNull();
  await rollout([]);
  await rawQuery("UPDATE groups SET workspace_modules=ARRAY['loans'] WHERE id=$1", [g.groupId]);
  expect((await PATCH(request(g, ['meetings']))).status).toBe(200);
  expect(await modules(g)).toEqual(['loans', 'meetings']);
});

it('rejects invalid versions, extra fields, non-chairpersons and a communication-only product', async () => {
  const a = await createTestGroup('chairperson');
  const b = await createTestGroup('chairperson', { product: 'chama_reminder' });
  const change = { templateId: 'vsla@1' };
  await rollout([a, b]);
  expect((await PATCH(request(a, { templateId: 'vsla@2' }))).status).toBe(422);
  expect((await PATCH(request(a, { ...change, groupId: b.groupId }))).status).toBe(422);
  expect((await PATCH(request(a, change, 'secretary'))).status).toBe(403);
  expect((await PATCH(request(b, change))).status).toBe(402);
  expect((await GET(request(b))).status).toBe(402);
  expect((await (await GET(request(a))).json()).data.templateId).toBeNull();
});

it('serialises concurrent additions, checks active chair membership and preserves unrelated groups', async () => {
  const a = await createTestGroup('chairperson');
  const b = await createTestGroup('chairperson');
  await rollout([a, b]);
  await rawQuery("UPDATE groups SET workspace_modules=ARRAY['welfare'] WHERE id=$1", [a.groupId]);
  const changes = await Promise.all(
    ['projects', 'meetings'].map((module) => PATCH(request(a, { templateId: 'rotary-club@1', additions: [module] }))),
  );
  expect(changes.map((r) => r.status)).toEqual([200, 200]);
  expect(await modules(a)).toEqual(expect.arrayContaining(['welfare', 'projects', 'meetings']));
  expect(await modules(b)).toBeNull();
  expect((await (await GET(request(b))).json()).data.templateId).toBeNull();
  const versions = await rawQuery("SELECT version FROM policies WHERE domain='workspace' AND group_id=$1", [a.groupId]);
  expect(versions).toEqual([{ version: 1 }]);
  const inactive = await createTestGroup('secretary');
  await rollout([inactive]);
  expect((await PATCH(request(inactive, { templateId: 'vsla@1' }))).status).toBe(403);
});
