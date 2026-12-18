export {};

const mockPost = jest.fn();
const mockCreate = jest.fn(() => ({ post: mockPost }));
const mockOAuth = jest.fn();

jest.mock('axios', () => ({
  __esModule: true,
  default: { create: mockCreate, get: mockOAuth, isAxiosError: () => true },
}));
jest.mock('@/lib/redis', () => ({ redis: { get: jest.fn().mockResolvedValue(null), set: jest.fn() } }));
jest.mock('@/lib/utils/mpesa-credential', () => ({ getSecurityCredential: () => 'sandbox-credential' }));

const payment = { amount: 100, phone: '254712345678', commandId: 'BusinessPayment' as const, remarks: 'KY-DIS-0001' };
const pilot = {
  requestId: 'KY-sandbox-request',
  shortcode: '600000',
  resultUrl: 'https://sandbox-callback.example/result',
  timeoutUrl: 'https://sandbox-callback.example/timeout',
};
const originalEnv = process.env.MPESA_ENV;

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
  mockOAuth.mockResolvedValue({ data: { access_token: 'sandbox-token', expires_in: '3600' } });
});

afterEach(() => {
  if (originalEnv === undefined) delete process.env.MPESA_ENV;
  else process.env.MPESA_ENV = originalEnv;
});

it('submits a single request to the sandbox using the persisted reference, even on an ambiguous network failure', async () => {
  process.env.MPESA_ENV = 'sandbox';
  const { initiateB2C } = await import('@/lib/services/daraja.service');
  mockPost.mockRejectedValueOnce(new Error('response lost'));

  await expect(initiateB2C(payment, pilot)).rejects.toThrow('response lost');
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'https://sandbox.safaricom.co.ke' }));
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledWith(
    '/mpesa/b2c/v1/paymentrequest',
    expect.objectContaining({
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
  await expect(initiateB2C(payment, pilot)).rejects.toThrow('requires Daraja sandbox');
  expect(mockOAuth).not.toHaveBeenCalled();
  expect(mockPost).not.toHaveBeenCalled();
});
