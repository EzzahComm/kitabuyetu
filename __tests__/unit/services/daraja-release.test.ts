jest.mock('@/lib/redis', () => ({ redis: { get: jest.fn(), set: jest.fn() } }));
jest.mock('@/lib/utils/mpesa-credential', () => ({ getSecurityCredential: () => 'fixture' }));
jest.mock('axios', () => ({ get: jest.fn(), create: jest.fn(), isAxiosError: () => true }));

const original = process.env;
afterEach(() => {
  process.env = original;
  jest.resetModules();
});
async function setup(version?: string) {
  process.env = {
    ...original,
    MPESA_ENV: 'sandbox',
    MPESA_CALLBACK_BASE_URL: 'https://example.invalid',
    MPESA_CALLBACK_TOKEN: 'fixture',
  };
  if (version) process.env.MPESA_B2C_API_VERSION = version;
  else delete process.env.MPESA_B2C_API_VERSION;
  const axios = jest.mocked((await import('axios')).default);
  const redis = jest.mocked((await import('@/lib/redis')).redis);
  redis.get.mockResolvedValue(null);
  redis.set.mockRejectedValue(new Error('offline'));
  axios.get.mockResolvedValue({ data: { access_token: 'fixture', expires_in: '3599' } });
  const post = jest.fn().mockResolvedValue({ data: { ConversationID: 'id' } });
  axios.create.mockReturnValue({ post } as unknown as ReturnType<typeof axios.create>);
  return { axios, redis, post, ...(await import('@/lib/services/daraja.service')) };
}
const payout = { commandId: 'BusinessPayment' as const, amount: 100, remarks: 'fixture', phone: '0712345678' };
const businessPayout = {
  commandId: 'BusinessPayBill' as const,
  receiverShortcode: '600001',
  receiverIdentifier: '4' as const,
  accountReference: 'test',
  amount: 100,
  remarks: 'fixture',
};

describe.each(['b2c v1', 'b2c v3', 'b2b'] as const)('request trace for %s', (flow) => {
  async function prepare() {
    const { post, initiateB2C, initiateB2B } = await setup(flow === 'b2c v3' ? 'v3' : undefined);
    const send = (recordRequestId: (id: string) => Promise<void>) =>
      flow === 'b2b'
        ? initiateB2B({ ...businessPayout, recordRequestId })
        : initiateB2C({ ...payout, recordRequestId });
    return { post, send };
  }

  test('records the outgoing ID before a single POST that times out', async () => {
    const { post, send } = await prepare();
    const recordRequestId = jest.fn(async () => {
      expect(post).not.toHaveBeenCalled();
    });
    post.mockRejectedValue(new Error('timeout'));
    await expect(send(recordRequestId)).rejects.toThrow('timeout');
    expect(recordRequestId).toHaveBeenCalledTimes(1);
    expect(recordRequestId).toHaveBeenCalledWith(post.mock.calls[0][1].OriginatorConversationID);
    expect(post).toHaveBeenCalledTimes(1);
  });

  test('does not send a payout if recording the ID fails', async () => {
    const { post, send } = await prepare();
    await expect(
      send(async () => {
        throw new Error('audit unavailable');
      }),
    ).rejects.toThrow('audit unavailable');
    expect(post).not.toHaveBeenCalled();
  });
});

test('OAuth tolerates cache outage and coalesces refresh', async () => {
  const { redis, axios, getAccessToken } = await setup();
  redis.get.mockRejectedValue(new Error('offline'));
  expect(await Promise.all([getAccessToken(), getAccessToken()])).toEqual(['fixture', 'fixture']);
  expect(axios.get).toHaveBeenCalledTimes(1);
  expect(redis.set).toHaveBeenCalledWith(expect.stringMatching(/^daraja:token:[a-f0-9]{64}$/), expect.any(String), {
    px: 3539000,
  });
});
test('rejects malformed expiry and avoids negative cache TTL', async () => {
  const { redis, axios, getAccessToken } = await setup();
  for (const expires_in of ['30bad', '30'])
    axios.get.mockResolvedValueOnce({ data: { access_token: 'fixture', expires_in } });
  await expect(getAccessToken()).rejects.toThrow('Invalid Daraja');
  await expect(getAccessToken()).resolves.toBe('fixture');
  expect(redis.set).not.toHaveBeenCalled();
});
test('legacy payout remains default', async () => {
  const { post, initiateB2C } = await setup();
  await initiateB2C(payout);
  expect(post.mock.calls[0][0]).toBe('/mpesa/b2c/v1/paymentrequest');
});
test('v3 sends one request on ambiguous timeout', async () => {
  const { post, initiateB2C } = await setup('v3');
  post.mockRejectedValue(new Error('timeout'));
  await expect(initiateB2C(payout)).rejects.toThrow('timeout');
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    '/mpesa/b2c/v3/paymentrequest',
    expect.objectContaining({ OriginatorConversationID: expect.stringMatching(/^[a-f0-9-]{36}$/) }),
  );
});

test('B2C preserves a provider error envelope without resubmitting', async () => {
  const { post, initiateB2C } = await setup();
  post.mockResolvedValueOnce({ data: { errorCode: '400.002.02', errorMessage: 'Invalid PartyA' } });
  await expect(initiateB2C(payout)).resolves.toMatchObject({
    responseCode: '400.002.02',
    responseDescription: 'Invalid PartyA',
  });
  expect(post).toHaveBeenCalledTimes(1);
});
