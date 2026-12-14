import { controls } from '@/lib/communications/controls';
const mockEnv = { WHATSAPP_PHONE_ID: 'sender', MPESA_ENV: 'production' };
jest.mock('@/lib/env', () => ({
  get env() {
    return mockEnv;
  },
}));
jest.mock('@/lib/integrations/whatsapp-client', () => ({ isWhatsAppConfigured: () => true }));
const original = process.env;
beforeEach(() => {
  process.env = {
    ...original,
    COMMUNICATION_PILOT_IDS: 'pilot',
    COMMUNICATION_APPROVED_SENDER_ID: 'sender',
    COMMUNICATION_WALLET_ENABLED: 'true',
    COMMUNICATION_PRICING_ENABLED: 'true',
    COMMUNICATION_BILLING_ENABLED: 'true',
    WHATSAPP_BILLING_ENABLED: 'true',
    WHATSAPP_TEMPLATE_SENDS_ENABLED: 'true',
    COMMUNICATION_TOPUPS_ENABLED: 'true',
    MPESA_CALLBACK_TOKEN: 'synthetic',
    COMMUNICATION_LIVE_PAYMENTS_ENABLED: 'true',
  };
});
afterEach(() => {
  process.env = original;
});
it.each([
  ['production', 'preview', false],
  ['production', 'development', false],
  ['sandbox', 'production', false],
  ['sandbox', 'preview', true],
  ['production', 'production', true],
] as const)('enforces %s payment credentials on %s deployments', (mpesa, deployment, allowed) => {
  mockEnv.MPESA_ENV = mpesa;
  process.env.VERCEL_ENV = deployment;
  if (mpesa === 'sandbox') process.env.COMMUNICATION_TEST_SENDER_ID = 'sender';
  expect(controls('pilot')).toMatchObject({ topups: allowed, dispatch: allowed });
  expect(controls('other')).toMatchObject({ topups: false, dispatch: false });
});

it('requires an explicitly designated sandbox sender', () => {
  mockEnv.MPESA_ENV = 'sandbox';
  process.env.VERCEL_ENV = 'preview';
  delete process.env.COMMUNICATION_TEST_SENDER_ID;
  expect(controls('pilot')).toMatchObject({ topups: false, dispatch: false });
});
