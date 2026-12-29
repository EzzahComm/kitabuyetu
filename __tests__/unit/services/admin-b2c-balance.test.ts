import { getFloat, receiveFloat, requestFloat } from '@/lib/services/admin-b2c-balance.service';
import { queryAccountBalance } from '@/lib/services/daraja.service';

const cache = new Map<string, unknown>();
jest.mock('@/lib/redis', () => ({
  redis: {
    set: async (key: string, value: unknown, options: { nx?: boolean }) => {
      if (options.nx && cache.has(key)) return null;
      cache.set(key, value);
      return 'OK';
    },
    get: async (key: string) => cache.get(key),
  },
}));
jest.mock('@/lib/services/daraja.service', () => ({ queryAccountBalance: jest.fn() }));

const query = jest.mocked(queryAccountBalance);
const ack = {
  responseCode: '0',
  conversationId: 'provider',
  originatorConversationId: 'origin',
  originatorId: 'id',
  responseDescription: 'accepted',
};
const result = {
  ResultCode: 0,
  ConversationID: 'provider',
  OriginatorConversationID: 'origin',
  ResultParameters: {
    ResultParameter: [
      {
        Key: 'AccountBalance',
        Value: 'Working Account|KES|50000|0|0&Utility Account|KES|328|310|18|0&Charges Paid Account|KES|0|0|0',
      },
    ],
  },
};
const original = process.env;
beforeEach(() => {
  jest.useFakeTimers();
  cache.clear();
  query.mockReset().mockResolvedValue(ack);
  process.env = {
    ...original,
    MPESA_ENV: 'production',
    VERCEL_ENV: 'production',
    MPESA_SHORTCODE: '111111',
    MPESA_B2C_SHORTCODE: '222222',
    MPESA_CALLBACK_BASE_URL: 'https://test.example',
    MPESA_CALLBACK_TOKEN: 'test-only',
  };
});
afterEach(() => {
  process.env = original;
  jest.useRealTimers();
});

it('uses only the B2C shortcode and handles an early result, duplicate and expiry', async () => {
  query.mockImplementationOnce(async (code, opts) => {
    expect(code).toBe('222222');
    await receiveFloat(new URL(opts!.resultUrl).searchParams, { Result: result });
    return ack;
  });
  await requestFloat();
  await receiveFloat(new URL(query.mock.calls[0][1]!.timeoutUrl).searchParams, { Result: result });
  expect(await getFloat()).toMatchObject({ state: 'confirmed', utility: 310, charges: 0, shortcode: '222222' });
  expect(await requestFloat()).toBe(false);
  expect(query).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(120000);
  expect(await getFloat()).toEqual(expect.objectContaining({ state: 'expired' }));
  expect(await getFloat()).not.toHaveProperty('utility');
});
it('ignores invalid signatures and mismatches on either conversation identifier', async () => {
  await requestFloat();
  const opts = query.mock.calls[0][1]!;
  const params = new URL(opts.resultUrl).searchParams;
  for (const key of ['ConversationID', 'OriginatorConversationID']) {
    await receiveFloat(params, { Result: { ...result, [key]: 'unrelated' } });
  }
  params.set('token', '0'.repeat(64));
  await receiveFloat(params, { Result: result });
  expect(await getFloat()).toMatchObject({ state: 'pending' });
  await receiveFloat(new URL(opts.timeoutUrl).searchParams, { Result: result });
  expect(await getFloat()).toMatchObject({ state: 'timeout' });
});
it('does not substitute collection funds or zero for missing utility funds', async () => {
  await requestFloat();
  await receiveFloat(new URL(query.mock.calls[0][1]!.resultUrl).searchParams, {
    Result: { ...result, ResultParameters: undefined },
  });
  expect(await getFloat()).toMatchObject({ state: 'failed' });
});
it('refuses a missing B2C shortcode before contacting Safaricom', async () => {
  delete process.env.MPESA_B2C_SHORTCODE;
  await expect(requestFloat()).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});
