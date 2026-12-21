import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { proxy } from '@/proxy';
import { POST as login } from '@/app/api/v1/auth/login/route';
import { GET as journals } from '@/app/api/v1/accounting/journals/route';
import { GET as reports } from '@/app/api/v1/accounting/reports/route';
import { GET as entitlements } from '@/app/api/v1/billing/entitlements/route';
import { withAdminDb } from '@/lib/db';
import { postSystemJournal } from '@/lib/services/accounting.service';
import { createTestGroup, subscribeTestGroup } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';
import { buildRequest } from './helpers/request';

jest.mock('@/lib/redis', () => ({
  ...jest.requireActual('@/lib/redis'),
  isAccountLocked: jest.fn().mockResolvedValue(false),
  clearLoginAttempts: jest.fn().mockResolvedValue(undefined),
  storeRefreshToken: jest.fn().mockResolvedValue(undefined),
  cached: (_key: string, _ttl: number, read: () => Promise<unknown>) => read(),
}));

beforeEach(resetDatabase);
afterAll(resetDatabase);

it('uses the same treasurer login from locked billing through journal and report access', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer', { subscribed: false });
  // Model an already verified group with no paid plan.
  await rawQuery("UPDATE groups SET status='active' WHERE id=$1", [groupId]);
  const password = randomUUID();
  const [{ phone }] = await rawQuery<{ phone: string }>(
    'UPDATE members SET password_hash=$1 WHERE id=$2 RETURNING phone',
    [await bcrypt.hash(password, 4), officerId],
  );
  const response = await login(
    buildRequest('/api/v1/auth/login', { method: 'POST', body: { identifier: phone, password } }),
  );
  expect(response.status).toBe(200);
  const {
    data: { accessToken },
  } = await response.json();

  async function get(path: string, handler: typeof journals, expected = 200) {
    const req = buildRequest(path, { headers: { authorization: 'Bearer ' + accessToken } });
    // Only the external rate limiter is stubbed during proxy verification.
    const limiter = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify([{ result: 1 }, { result: 1 }])));
    const result = await proxy(req).finally(() => limiter.mockRestore());
    expect(result.status).toBe(200);
    const headers: Record<string, string> = {};
    result.headers.forEach((value, key) => {
      if (key.startsWith('x-middleware-request-')) headers[key.slice('x-middleware-request-'.length)] = value;
    });
    expect(headers['x-group-id']).toBe(groupId);
    const res = await handler(buildRequest(path, { headers }));
    expect(res.status).toBe(expected);
    return (await res.json()).data;
  }

  const journalPath = '/api/v1/accounting/journals';
  const billingPath = '/api/v1/billing/entitlements';
  expect((await get(billingPath, entitlements)).products).toEqual([]);
  await get(journalPath, journals, 402);

  // Provision the fixture directly. Callback settlement is tested separately.
  await subscribeTestGroup(groupId);
  expect((await get(billingPath, entitlements)).products).toEqual(['kitabu_yetu']);
  const entryDate = '2024-02-29';
  const id = await withAdminDb((db) =>
    postSystemJournal(
      db,
      groupId,
      officerId,
      'Acceptance fixture',
      [
        { accountCode: '1001', debit: 120.25 },
        { accountCode: '3001', credit: 120.25 },
      ],
      { entryDate, isTest: false },
    ),
  );
  expect((await get(journalPath, journals)).items).toEqual([expect.objectContaining({ id, entryDate })]);
  const report = (type: string) =>
    get(`/api/v1/accounting/reports?type=${type}&from=${entryDate}&to=${entryDate}&asOf=${entryDate}`, reports);
  expect(await report('trial_balance')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ accountCode: '1001', totalDebits: '120.25' }),
      expect.objectContaining({ accountCode: '3001', totalCredits: '120.25' }),
    ]),
  );
  expect(await report('balance_sheet')).toMatchObject({ totalAssets: '120.25', totalEquity: '120.25' });
  expect(await report('profit_and_loss')).toMatchObject({ totalExpenses: '0.00' });
  expect(await report('cash_flow')).toMatchObject({ closingCash: '120.25', reconciles: true });
  expect(await report('equity_changes')).toMatchObject({ totalClosing: '120.25' });
});
