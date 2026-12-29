import { recordGift } from '@/lib/services/happy-dollar.service';
import { duesBook } from '@/lib/services/dues.service';
import { GET, POST } from '@/app/api/v1/meetings/club/route';
import { PATCH } from '@/app/api/v1/settings/workspace/route';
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

it('keeps Rotary profiles and appointments scoped without granting account roles', async () => {
  const { GET: read, POST: write } = await import('@/app/api/v1/meetings/club/records/route');
  const { a, b, memberId } = await pilot();
  function records(group: Group, body?: unknown, permissions = ['meetings.manage', 'members.manage']) {
    const headers = authHeaders({ groupId: group.groupId, userId: group.officerId, role: 'chairperson', permissions });
    return (body ? write : read)(
      buildRequest('/api/v1/meetings/club/records', { headers, method: body ? 'POST' : 'GET', body }),
    );
  }
  const profile = {
    action: 'profile',
    memberId,
    classification: 'Education',
    inductionDate: '2020-02-29',
    rotaryNumber: '00123',
    revision: 0,
  };
  expect((await records(a, undefined, ['meetings.manage'])).status).toBe(403);
  expect((await records(a, profile)).status).toBe(200);
  expect((await records(a, profile)).status).toBe(409);
  expect((await records(a, { ...profile, memberId: a.officerId })).status).toBe(409);
  const term = { action: 'term', memberId, office: 'President', year: 2026, previous: null };
  expect((await records(a, term)).status).toBe(200);
  expect((await records(a, { ...term, year: 2027 })).status).toBe(200);
  expect((await records(a, term)).status).toBe(409);
  expect((await (await records(b)).json()).data).toEqual({ profiles: [], terms: [] });
  expect((await (await records(a)).json()).data.terms).toHaveLength(2);
  expect((await (await club(a)).json()).data.members).toContainEqual(
    expect.objectContaining({ id: memberId, role: 'member' }),
  );
  expect((await records(a, { ...term, previous: memberId, memberId: null })).status).toBe(200);
  expect((await (await records(a)).json()).data.terms).toHaveLength(1);
});

it('keeps partial guest gifts and withdrawn pledges out of dues', async () => {
  const { a, b } = await pilot();
  const ctx = { groupId: a.groupId, userId: a.officerId, role: 'chairperson' };
  const other = { ...ctx, groupId: b.groupId, userId: b.officerId };
  const pledge = {
    category: 'Community project',
    method: 'pledge',
    amount: 100,
    guestName: 'Visitor',
    requestId: crypto.randomUUID(),
    note: 'July',
  } as const;
  await recordGift(ctx, { ...pledge, action: 'give' });
  const cash = {
    action: 'give',
    category: pledge.category,
    method: 'cash',
    amount: 60,
    guestId: pledge.requestId,
    pledgeId: pledge.requestId,
    requestId: crypto.randomUUID(),
    note: '',
  } as const;
  await expect(recordGift(other, cash)).rejects.toThrow();
  await recordGift(ctx, cash);
  await expect(recordGift(ctx, { ...cash, requestId: crypto.randomUUID() })).rejects.toThrow();
  await recordGift(ctx, { action: 'withdraw', id: pledge.requestId });
  await expect(recordGift(ctx, { ...cash, amount: 10, requestId: crypto.randomUUID() })).rejects.toThrow();
  const book = await duesBook(ctx);
  expect(book.rotary?.gifts.map((x) => x.state).sort()).toEqual(['received', 'withdrawn']);
  expect(book.rotary?.totals).toEqual([]);
  expect(book.members.every((m) => Number(m.outstanding) === 0)).toBe(true);
  expect(await rawQuery('SELECT id FROM dues_invoices WHERE group_id=$1', [a.groupId])).toEqual([]);
});

jest.mock('@/lib/redis', () => ({
  ...jest.requireActual('@/lib/redis'),
  acquireStkLock: jest.fn().mockResolvedValue(true),
  cacheMpesaStatus: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/services/daraja.service', () => ({
  ...jest.requireActual('@/lib/services/daraja.service'),
  initiateStkPush: jest.fn().mockResolvedValue({
    checkoutRequestId: 'happy-checkout',
    merchantRequestId: 'happy-merchant',
    responseCode: '0',
    responseDescription: 'Accepted',
  }),
}));
jest.mock('@/lib/services/mpesa-spine.service', () => ({
  ...jest.requireActual('@/lib/services/mpesa-spine.service'),
  IS_SANDBOX: false,
}));

it.each([true, false])('settles voluntary giving directly to income once, member %s', async (member) => {
  const { a, b } = await pilot();
  const ctx = { groupId: a.groupId, userId: a.officerId, role: 'chairperson' };
  const { initiateSTKPush, handleSTKCallback } = await import('@/lib/services/mpesa-stk.service');
  const membershipId = (await duesBook(ctx)).members[0].id;
  const request = {
    action: 'give',
    method: 'mpesa',
    ...(member ? { membershipId } : { guestName: 'Guest', phone: '0712345678' }),
    requestId: crypto.randomUUID(),
    amount: 10,
    category: 'Happy Dollar',
    note: '',
  } as const;
  if (member) await expect(recordGift({ ...ctx, groupId: b.groupId, userId: b.officerId }, request)).rejects.toThrow();
  const payer = (await recordGift(ctx, request))!;
  await expect(recordGift(ctx, request)).rejects.toThrow();
  await initiateSTKPush({
    ...payer,
    groupId: a.groupId,
    initiatedBy: a.officerId,

    purpose: member ? 'happy_dollar' : 'rotary_gift',
    accountReference: 'HAPPYDOLLAR',
    description: 'Happy Dollar',
  });
  const callback = {
    Body: {
      stkCallback: {
        MerchantRequestID: 'happy-merchant',
        CheckoutRequestID: 'happy-checkout',
        ResultCode: 0,
        ResultDesc: 'OK',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: 10 },
            { Name: 'MpesaReceiptNumber', Value: 'HAPPY12345' },
            { Name: 'PhoneNumber', Value: payer.phone },
          ],
        },
      },
    },
  };
  const settle = () => handleSTKCallback(callback, '127.0.0.1', { skipIpCheck: true });
  await Promise.all([settle(), settle()]);
  const paid = await duesBook(ctx, membershipId);
  expect(paid.invoices).toEqual([]);
  expect(paid.rotary?.gifts).toMatchObject([
    { membership_id: member ? membershipId : null, amount: '10.00', state: 'received', receipt: 'HAPPY12345' },
  ]);
  expect(paid.rotary?.totals).toEqual([]);
  expect(Number(paid.members.find((m) => m.id === membershipId)?.outstanding)).toBe(0);
  expect(await rawQuery('SELECT id FROM contributions WHERE group_id=$1', [a.groupId])).toEqual([]);
  expect(
    await rawQuery(
      `SELECT account_code,debit::text,credit::text FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.group_id=$1 ORDER BY account_code`,
      [a.groupId],
    ),
  ).toEqual([
    { account_code: '1001', debit: '10.00', credit: '0.00' },
    { account_code: '4004', debit: '0.00', credit: '10.00' },
  ]);
});
