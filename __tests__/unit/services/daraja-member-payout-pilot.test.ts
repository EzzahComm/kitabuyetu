export {};

const mockPost = jest.fn();
const mockCreate = jest.fn(() => ({ post: mockPost }));
const mockOAuth = jest.fn();

jest.mock('axios', () => ({
  __esModule: true,
  default: { create: mockCreate, get: mockOAuth, isAxiosError: () => true },
}));
jest.mock('@/lib/redis', () => ({
  redis: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK') },
}));
jest.mock('@/lib/utils/mpesa-credential', () => ({ getSecurityCredential: () => 'sandbox-credential' }));

const payment = { amount: 100, phone: '254712345678', commandId: 'BusinessPayment' as const, remarks: 'KY-DIS-0001' };
const pilot = {
  requestId: 'KY-sandbox-request',
  environment: 'sandbox' as const,
  shortcode: '600000',
  resultUrl: 'https://sandbox-callback.example/result',
  timeoutUrl: 'https://sandbox-callback.example/timeout',
};
const envKeys = [
  'MPESA_ENV',
  'MPESA_SHORTCODE',
  'MPESA_CONSUMER_KEY',
  'MPESA_CONSUMER_SECRET',
  'MPESA_B2C_CONSUMER_KEY',
  'MPESA_B2C_CONSUMER_SECRET',
  'MPESA_MEMBER_PAYOUT_LIVE_ENABLED',
  'MPESA_B2C_SHORTCODE',
  'MPESA_CALLBACK_TOKEN',
  'MPESA_CALLBACK_BASE_URL',
] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  process.env.MPESA_CONSUMER_KEY = 'fixture-key';
  process.env.MPESA_CONSUMER_SECRET = 'fixture-secret';
  delete process.env.MPESA_B2C_CONSUMER_KEY;
  delete process.env.MPESA_B2C_CONSUMER_SECRET;
  mockOAuth.mockResolvedValue({ data: { access_token: 'sandbox-token', expires_in: '3600' } });
});

afterEach(() => {
  for (const key of envKeys) {
    const original = originalEnv[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

it.each([
  ['BusinessPayment', '/mpesa/b2c/v1/paymentrequest'],
  ['BusinessPayToPochi', '/mpesa/b2pochi/v1/paymentrequest'],
] as const)('submits %s once using the persisted reference even on network failure', async (commandId, endpoint) => {
  process.env.MPESA_ENV = 'sandbox';
  const { initiateB2C } = await import('@/lib/services/daraja.service');
  mockPost.mockRejectedValueOnce(new Error('response lost'));

  await expect(initiateB2C({ ...payment, commandId }, pilot)).rejects.toThrow('response lost');
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://sandbox.safaricom.co.ke' }));
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({
      CommandID: commandId,
      OriginatorConversationID: pilot.requestId,
      PartyA: pilot.shortcode,
      PartyB: payment.phone,
      ResultURL: pilot.resultUrl,
      QueueTimeOutURL: pilot.timeoutUrl,
    }),
    { timeout: 5_000 },
  );
});

it('rejects a pilot dispatch in production before fetching an OAuth token', async () => {
  process.env.MPESA_ENV = 'production';
  const { initiateB2C } = await import('@/lib/services/daraja.service');
  await expect(initiateB2C(payment, pilot)).rejects.toThrow('does not match the Daraja client');
  await expect(initiateB2C(payment, { ...pilot, environment: 'production' })).rejects.toThrow('dispatch is disabled');
  expect(mockOAuth).not.toHaveBeenCalled();
  expect(mockPost).not.toHaveBeenCalled();
});

it('uses the confirmed production endpoints and explicit sender shortcode when the live pilot is enabled', async () => {
  process.env.MPESA_ENV = 'production';
  process.env.MPESA_MEMBER_PAYOUT_LIVE_ENABLED = 'true';
  process.env.MPESA_B2C_SHORTCODE = '700001';
  process.env.MPESA_CALLBACK_TOKEN = 'fake-pilot-token';
  process.env.MPESA_CALLBACK_BASE_URL = 'https://kitabu.example';
  const { initiateB2C, queryAccountBalance, queryTransactionStatus } = await import('@/lib/services/daraja.service');
  mockPost.mockResolvedValue({ data: { ResponseCode: '0', OriginatorConversationID: 'orig', ConversationID: 'conv' } });

  await initiateB2C(payment, { ...pilot, environment: 'production', shortcode: '700001' });
  const urls = {
    environment: 'production' as const,
    resultUrl: 'https://kitabu.example/check',
    timeoutUrl: 'https://kitabu.example/timeout',
  };
  await queryAccountBalance('700001', urls);
  await queryTransactionStatus(
    {
      transactionId: 'ABC12345',
      partyA: '700001',
      identifierType: '4',
      remarks: 'Verify payout',
    },
    urls,
  );
  for (const [, payload] of mockPost.mock.calls.slice(1))
    expect(payload).toMatchObject({ ResultURL: urls.resultUrl, QueueTimeOutURL: urls.timeoutUrl });

  expect(mockOAuth).toHaveBeenCalledWith(
    'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials',
    expect.anything(),
  );
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://api.safaricom.co.ke' }));
  expect(mockPost.mock.calls.map(([path, payload]) => [path, payload.PartyA])).toEqual([
    ['/mpesa/b2c/v1/paymentrequest', '700001'],
    ['/mpesa/accountbalance/v1/query', '700001'],
    ['/mpesa/transactionstatus/v1/query', '700001'],
  ]);
});

it.each(['sandbox', 'production'])(
  'targets B2B v1 on %s with authenticated callbacks and never retries a lost response',
  async (environment) => {
    process.env.MPESA_ENV = environment;
    process.env.MPESA_CALLBACK_TOKEN = 'fixture-token';
    process.env.MPESA_CALLBACK_BASE_URL = 'https://kitabu.example';
    process.env.MPESA_SHORTCODE = '123456';
    const { initiateB2B } = await import('@/lib/services/daraja.service');
    mockPost.mockRejectedValueOnce(new Error('ack lost'));
    await expect(
      initiateB2B({
        amount: 100,
        receiverShortcode: '654321',
        receiverIdentifier: '2',
        commandId: 'BusinessBuyGoods',
        accountReference: 'REF-123',
        remarks: 'Test shop',
      }),
    ).rejects.toThrow('ack lost');
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: environment === 'sandbox' ? 'https://sandbox.safaricom.co.ke' : 'https://api.safaricom.co.ke',
      }),
    );
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost).toHaveBeenCalledWith(
      '/mpesa/b2b/v1/paymentrequest',
      expect.objectContaining({
        PartyA: '123456',
        PartyB: '654321',
        CommandID: 'BusinessBuyGoods',
        AccountReference: 'REF-123',
        QueueTimeOutURL: 'https://kitabu.example/api/v1/mpesa/b2b?type=timeout&token=fixture-token',
        ResultURL: 'https://kitabu.example/api/v1/mpesa/b2b?type=result&token=fixture-token',
      }),
    );
  },
);
