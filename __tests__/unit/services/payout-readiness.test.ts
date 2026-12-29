import { assertPayoutReady } from '@/lib/services/payout-readiness';
import { getSecurityCredential } from '@/lib/utils/mpesa-credential';
jest.mock('@/lib/utils/mpesa-credential', () => ({ getSecurityCredential: jest.fn() }));
const original = process.env;
beforeEach(() => {
  process.env = {
    ...original,
    MPESA_ENV: 'sandbox',
    VERCEL_ENV: 'preview',
    MPESA_SHORTCODE: '123456',
    MPESA_B2C_SHORTCODE: '654321',
    MPESA_CONSUMER_KEY: 'example',
    MPESA_CONSUMER_SECRET: 'example',
    MPESA_CALLBACK_BASE_URL: 'https://example.invalid',
    MPESA_CALLBACK_TOKEN: 'test',
  };
  delete process.env.MPESA_B2C_CONSUMER_KEY;
  delete process.env.MPESA_B2C_CONSUMER_SECRET;
  jest.mocked(getSecurityCredential).mockReturnValue('fixture');
});

it('blocks B2C before reserving funds when only one dedicated OAuth field is set', () => {
  process.env.MPESA_B2C_CONSUMER_KEY = 'b2c-app';
  expect(() => assertPayoutReady('b2c')).toThrow(/OAuth configuration/);
  expect(() => assertPayoutReady('b2b')).not.toThrow();
  expect(() => assertPayoutReady('pochi')).not.toThrow();
  process.env.MPESA_B2C_CONSUMER_SECRET = 'b2c-secret';
  expect(() => assertPayoutReady('b2c')).not.toThrow();
});
afterEach(() => {
  process.env = original;
});
it.each(['b2c', 'b2b', 'pochi'] as const)('checks %s before reserving any funds', (channel) => {
  expect(() => assertPayoutReady(channel)).not.toThrow();
  process.env.MPESA_ENV = 'production';
  expect(() => assertPayoutReady(channel)).toThrow(/environment/);
  process.env.MPESA_ENV = 'sandbox';
  process.env.MPESA_CALLBACK_BASE_URL = 'http://wrong.example';
  expect(() => assertPayoutReady(channel)).toThrow(/callback/);
  process.env.MPESA_CALLBACK_BASE_URL = 'https://example.invalid';
  jest.mocked(getSecurityCredential).mockReturnValue('');
  expect(() => assertPayoutReady(channel)).toThrow(/credential/);
  jest.mocked(getSecurityCredential).mockImplementation(() => {
    throw new Error('sensitive detail');
  });
  expect(() => assertPayoutReady(channel)).toThrow(/initiator credential/);
});
