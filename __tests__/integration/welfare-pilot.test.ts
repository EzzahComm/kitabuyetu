import { POST as scheme } from '@/app/api/v1/welfare/schemes/route';
import { POST as claim } from '@/app/api/v1/welfare/route';
import { PATCH as review } from '@/app/api/v1/welfare/[id]/route';
import { GET as updates } from '@/app/api/v1/welfare/updates/route';
import { POST as issue, GET as verify } from '@/app/api/v1/welfare/card/route';
import { authHeaders, buildRequest } from './helpers/request';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

async function identity(groupId: string, userId: string, role: string) {
  const [row] = await rawQuery<{ permissions: string[] }>(
    'SELECT permissions FROM roles WHERE group_id IS NULL AND code=$1',
    [role],
  );
  return authHeaders({ groupId, userId, role, permissions: row.permissions });
}

describe('Welfare Yetu pilot', () => {
  beforeAll(resetDatabase);
  afterAll(resetDatabase);
  it.each(['kitabu_yetu', 'welfare_yetu'] as const)('%s isolates cards, claims and notices', async (product) => {
    const { groupId, officerId } = await createTestGroup('treasurer', { product });
    if (product === 'welfare_yetu')
      await rawQuery("UPDATE groups SET workspace_modules=ARRAY['welfare'] WHERE id=$1", [groupId]);
    const manager = await identity(groupId, officerId, 'treasurer');
    const member = await identity(groupId, await addGroupOfficer(groupId, officerId, 'member'), 'member');
    const other = await createTestGroup();
    const outsider = await identity(other.groupId, other.officerId, 'treasurer');
    const path = '/api/v1/welfare';
    const post = (suffix: string, headers: Record<string, string>, body: Record<string, unknown>) =>
      buildRequest(path + suffix, { headers, method: 'POST', body });
    const card = await issue(post('/card', member, {}));
    expect(card.status).toBe(200);
    const url = path + '/card?token=' + (await card.json()).data.token;
    for (const [headers, status] of [
      [manager, 200],
      [member, 403],
      [outsider, 404],
    ] as const) {
      expect((await verify(buildRequest(url, { headers }))).status).toBe(status);
    }
    const result = await scheme(
      post('/schemes', manager, {
        action: 'create',
        name: 'Care',
        benefitLimit: 1000,
        minimumPaid: 0,
        monthlyDue: 100,
      }),
    );
    expect(result.status).toBe(200);
    const schemeId = (await result.json()).data.id;
    const title = 'Private hospital support';
    const request = await claim(post('', member, { schemeId, title, requestType: 'hospital', amountRequested: 500 }));
    expect(request.status).toBe(201);
    const id = (await request.json()).data.id;
    const decision = (headers: Record<string, string>) =>
      review(
        buildRequest(path + '/' + id, {
          headers,
          method: 'PATCH',
          body: { action: 'reject', rejectionReason: 'Duplicate request' },
        }),
        { params: Promise.resolve({ id }) },
      );
    expect((await decision(member)).status).toBe(403);
    expect((await decision(outsider)).status).toBe(404);
    expect((await decision(manager)).status).toBe(200);
    const inbox = await updates(buildRequest(path + '/updates', { headers: member }));
    expect(inbox.status).toBe(200);
    const { data } = await inbox.json();
    expect(data.items.map((item: { reference_type: string }) => item.reference_type)).toEqual([
      'welfare:rejected',
      'welfare:pending',
    ]);
    expect(JSON.stringify(data)).not.toContain(title);
    expect(JSON.stringify(data)).not.toContain('Duplicate request');
  });
});
