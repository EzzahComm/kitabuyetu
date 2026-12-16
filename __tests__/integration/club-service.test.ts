import { GET, POST } from '@/app/api/v1/meetings/club/route';
import { PATCH } from '@/app/api/v1/settings/workspace/route';
import { __resetSubscriptionCache } from '@/lib/auth/subscription-gate';
import { authHeaders, buildRequest } from './helpers/request';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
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
beforeEach(async () => {
  await resetDatabase();
  __resetSubscriptionCache();
});
afterEach(async () => {
  await rollout([]);
});
function club(g: Group, body?: unknown, member?: string) {
  const headers = authHeaders({
    groupId: g.groupId,
    userId: member ?? g.officerId,
    role: member ? 'member' : 'chairperson',
    permissions: member ? ['meetings.view'] : ['meetings.manage'],
  });
  return (body ? POST : GET)(buildRequest('/api/v1/meetings/club', { headers, method: body ? 'POST' : 'GET', body }));
}
async function pilot() {
  const a = await createTestGroup('chairperson');
  const b = await createTestGroup('chairperson');
  await rollout([a, b]);
  expect((await club(a)).status).toBe(403);
  for (const g of [a, b]) expect((await PATCH(request(g, { templateId: 'rotary-club@1' }))).status).toBe(200);
  return { a, b, memberId: await addGroupOfficer(a.groupId, a.officerId, 'member') };
}
it('scopes rosters, permission, attendance and rollback to eligible groups', async () => {
  const { a, b, memberId } = await pilot();
  expect((await club(a, undefined, memberId)).status).toBe(403);
  const rosterId = (await (await club(a, { action: 'committee', title: 'Service' })).json()).data.rosterId;
  const assign = { action: 'assign', position: 'chair', rosterId, memberId };
  expect((await club(b, { ...assign, memberId: b.officerId })).status).toBe(422);
  expect((await club(a, { ...assign, memberId: b.officerId })).status).toBe(422);
  expect((await club(a, assign)).status).toBe(200);
  expect((await club(a, assign)).status).toBe(409);
  expect((await (await club(b)).json()).data.rosters).toEqual([]);
  await rawQuery(
    `WITH mt AS (INSERT INTO meetings(group_id,title,scheduled_at,created_by,status) VALUES ($1,'Weekly',now()-interval '1 day',$2,'completed') RETURNING id,group_id)
 INSERT INTO meeting_attendance(group_id,meeting_id,member_id,status,marked_by) SELECT group_id,id,$3,'late',$2 FROM mt`,
    [a.groupId, a.officerId, memberId],
  );
  expect((await (await club(a)).json()).data.members).toContainEqual(
    expect.objectContaining({ id: memberId, attended: 1, marked: 1 }),
  );
  await rollout([]);
  expect((await club(a)).status).toBe(403);
  await rollout([a]);
  expect((await (await club(a)).json()).data.assignments).toHaveLength(1);
  expect((await club(a, { action: 'remove', rosterId, memberId })).status).toBe(200);
});
it('serializes the last slot and preserves marked and archived service', async () => {
  const { a, memberId } = await pilot();
  const shift = {
    action: 'shift',
    title: 'Cleanup',
    capacity: 1,
    startsAt: new Date(Date.now() - 60000).toISOString(),
  };
  const rosterId = (await (await club(a, shift)).json()).data.rosterId;
  const assign = { action: 'assign', position: 'volunteer', rosterId, memberId };
  const results = await Promise.all([club(a, assign), club(a, { ...assign, memberId: a.officerId })]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const record = { action: 'record', rosterId, memberId: results[0].ok ? memberId : a.officerId, minutes: 90 };
  expect((await club(a, record)).status).toBe(200);
  expect((await club(a, { action: 'remove', rosterId, memberId: record.memberId })).status).toBe(409);
  expect((await club(a, { action: 'archive', rosterId })).status).toBe(200);
  expect((await club(a, record)).status).toBe(422);
  expect((await (await club(a)).json()).data.assignments[0].minutes).toBe(90);
  const future = (await (await club(a, { ...shift, startsAt: new Date(Date.now() + 86400000).toISOString() })).json())
    .data.rosterId;
  expect((await club(a, { ...assign, rosterId: future })).status).toBe(200);
  expect((await club(a, { ...record, rosterId: future, memberId })).status).toBe(422);
});
