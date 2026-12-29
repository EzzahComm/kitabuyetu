import axios from 'axios';
import { after } from 'next/server';
import { POST as collect } from '@/app/api/v1/welfare/collect/route';
import { GET as statement } from '@/app/api/v1/welfare/statement/route';
import { POST as callback } from '@/app/api/v1/mpesa/callback/route';
import { authHeaders, buildRequest } from './helpers/request';
import { createTestGroup, addGroupOfficer, subscribeTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }));
jest.mock('axios', () => {
  process.env.MPESA_CALLBACK_TOKEN = 'welfare-test-only';
  process.env.MPESA_ENV = 'sandbox';
  return { create: jest.fn(), get: jest.fn(), isAxiosError: () => false };
});
jest.mock('@/lib/redis', () => ({
  redis: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK') },
  cacheMpesaStatus: jest.fn(),
  acquireStkLock: jest.fn().mockResolvedValue(true),
  releaseStkLock: jest.fn(),
}));

describe('M-Pesa welfare collection through the Daraja HTTP boundary', () => {
  beforeAll(resetDatabase);
  afterAll(resetDatabase);
  it.each(['kitabu_yetu', 'welfare_yetu'] as const)(
    '%s posts a single receipt after callback replay',
    async (product) => {
      const { groupId, officerId } = await createTestGroup('treasurer', { subscribed: false });
      await subscribeTestGroup(groupId, 'starter', product);
      if (product === 'welfare_yetu')
        await rawQuery("UPDATE groups SET workspace_modules=ARRAY['welfare'] WHERE id=$1", [groupId]);
      const userId = await addGroupOfficer(groupId, officerId, 'member');
      const [{ permissions }] = await rawQuery<{ permissions: string[] }>(
        "SELECT permissions FROM roles WHERE group_id IS NULL AND code='member'",
      );
      const headers = authHeaders({ groupId, userId, role: 'member', permissions });
      const [{ id: schemeId }] = await rawQuery<{ id: string }>(
        "INSERT INTO welfare_schemes(group_id,name,minimum_paid,benefit_limit) VALUES($1,'Care',0,5000) RETURNING id",
        [groupId],
      );
      const receipt = product === 'kitabu_yetu' ? 'WEL0000001' : 'WEL0000002';
      const checkout = 'ws_CO_' + receipt + Date.now();
      const provider = {
        MerchantRequestID: 'merchant-' + receipt,
        CheckoutRequestID: checkout,
        ResponseCode: '0',
        ResponseDescription: 'Accepted',
        CustomerMessage: 'Accepted',
      };
      const post = jest.fn().mockResolvedValue({ data: provider });
      jest.mocked(axios.get).mockResolvedValue({ data: { access_token: 'test', expires_in: '3600' } });
      jest.mocked(axios.create).mockReturnValue({ post } as unknown as ReturnType<typeof axios.create>);
      const prompt = (amount = 100) =>
        collect(buildRequest('/api/v1/welfare/collect', { headers, method: 'POST', body: { amount, schemeId } }));
      process.env.WELFARE_COLLECTION_GROUPS = '';
      expect((await prompt()).status).toBeGreaterThanOrEqual(400);
      expect(post).not.toHaveBeenCalled();
      process.env.WELFARE_COLLECTION_GROUPS = groupId;
      await rawQuery("UPDATE accounts SET is_active=false WHERE group_id=$1 AND account_code='2102'", [groupId]);
      const blocked = await prompt();
      expect(blocked.status).toBeLessThan(500);
      expect(await blocked.text()).toContain('welfare ledger accounts');
      expect(post).not.toHaveBeenCalled();
      await rawQuery("UPDATE accounts SET is_active=true WHERE group_id=$1 AND account_code='2102'", [groupId]);
      const response = await prompt();
      expect(response.status).toBe(200);
      expect((await response.json()).data.checkoutRequestId).toBe(checkout);
      expect(post).toHaveBeenCalledTimes(1);
      const [path, payload] = post.mock.calls[0];
      expect(path).toBe('/mpesa/stkpush/v1/processrequest');
      expect(payload.Amount).toBe(100);
      const url = new URL(payload.CallBackURL);
      expect(url.pathname).toBe('/api/v1/mpesa/callback');
      expect(url.searchParams.get('token')).toBe('welfare-test-only');
      const body = {
        Body: {
          stkCallback: {
            MerchantRequestID: provider.MerchantRequestID,
            CheckoutRequestID: checkout,
            ResultCode: 0,
            ResultDesc: 'Success',
            CallbackMetadata: {
              Item: [
                { Name: 'Amount', Value: 100 },
                { Name: 'PhoneNumber', Value: payload.PhoneNumber },
                { Name: 'MpesaReceiptNumber', Value: receipt },
                { Name: 'TransactionDate', Value: 20260729154000 },
              ],
            },
          },
        },
      };
      const deliver = (query: string, event: unknown = body) =>
        callback(
          buildRequest(url.pathname + query, {
            method: 'POST',
            headers: { 'x-forwarded-for': '196.201.214.200' },
            body: event,
          }),
        );
      const queue = jest.mocked(after);
      queue.mockClear();
      expect((await deliver('?token=invalid')).status).toBe(200);
      expect(queue).not.toHaveBeenCalled();
      const history = async () =>
        (await (await statement(buildRequest('/api/v1/welfare/statement?schemeId=' + schemeId, { headers }))).json())
          .data.rows;
      expect(await history()).toEqual([]);
      const cancelled = checkout + '-cancelled';
      post.mockResolvedValueOnce({
        data: { ...provider, CheckoutRequestID: cancelled, MerchantRequestID: 'cancelled-' + receipt },
      });
      expect((await prompt(101)).status).toBe(200);
      await deliver(url.search, {
        Body: {
          stkCallback: {
            MerchantRequestID: 'cancelled-' + receipt,
            CheckoutRequestID: cancelled,
            ResultCode: 1032,
            ResultDesc: 'Cancelled',
          },
        },
      });
      const [cancelTask] = queue.mock.calls[0];
      if (typeof cancelTask !== 'function') throw Error('Missing deferred cancellation');
      await cancelTask();
      expect(
        await rawQuery('SELECT status FROM payments WHERE group_id=$1 AND mpesa_checkout_request_id=$2', [
          groupId,
          cancelled,
        ]),
      ).toEqual([{ status: 'failed' }]);
      expect(await history()).toEqual([]);
      queue.mockClear();
      for (let i = 0; i < 2; i++) {
        expect((await deliver(url.search)).status).toBe(200);
        const [task] = queue.mock.calls[i];
        if (typeof task !== 'function') throw Error('Missing deferred callback');
        await task();
        expect(await history()).toEqual([
          expect.objectContaining({ scheme: 'Care', mpesa_receipt_number: receipt, amount: '100.00' }),
        ]);
      }
      expect(
        await rawQuery(
          `SELECT processed, processing_error FROM mpesa_callbacks WHERE body #>> '{Body,stkCallback,CheckoutRequestID}'=$1`,
          [checkout],
        ),
      ).toEqual(Array(2).fill({ processed: true, processing_error: null }));
      expect(
        await rawQuery(
          `SELECT a.account_code,l.debit::int,l.credit::int FROM journal_lines l JOIN accounts a ON a.id=l.account_id JOIN journal_entries j ON j.id=l.journal_entry_id WHERE j.group_id=$1 AND j.reference=$2 ORDER BY a.account_code`,
          [groupId, receipt],
        ),
      ).toEqual([
        { account_code: '1001', debit: 100, credit: 0 },
        { account_code: '2102', debit: 0, credit: 100 },
      ]);
      expect(
        await rawQuery(
          "SELECT id FROM notifications WHERE group_id=$1 AND member_id=$2 AND reference_type='welfare:receipt'",
          [groupId, userId],
        ),
      ).toHaveLength(1);
    },
  );
});
