import { controls, singleUsePilot } from '@/lib/communications/controls';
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

describe('group rollout', () => {
  beforeEach(() => {
    mockEnv.MPESA_ENV = 'production';
    process.env.VERCEL_ENV = 'production';
  });

  it('allows setup across groups without allowing payment or dispatch', () => {
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'setup';
    for (const id of ['pilot', 'new']) {
      expect(controls(id)).toMatchObject({
        wallet: true,
        pricing: true,
        dispatch: false,
        topups: false,
        schedule: false,
      });
    }
    expect(controls('new', 'organization').wallet).toBe(false);
    expect(controls('').wallet).toBe(false);
  });

  it('requires explicit rollout, opt-out handling and the payment switch', () => {
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'all';
    expect(controls('new').dispatch).toBe(false);
    process.env.WHATSAPP_INBOUND_ENABLED = 'true';
    expect(controls('new')).toMatchObject({ wallet: true, dispatch: true, topups: true });
    expect(controls('new', 'organization').wallet).toBe(false);
    process.env.COMMUNICATION_LIVE_PAYMENTS_ENABLED = 'false';
    expect(controls('new').topups).toBe(false);
    process.env.COMMUNICATION_WALLET_ENABLED = 'false';
    expect(controls('new')).toMatchObject({ wallet: false, dispatch: false, topups: false });
  });

  it('fails closed for typos, keeps the single-use pilot by default and supports rehearsal', () => {
    expect(singleUsePilot()).toBe(true);
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'ALL';
    expect(controls('pilot').wallet).toBe(false);
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'all';
    expect(singleUsePilot()).toBe(false);
    process.env.COMMUNICATION_SINGLE_USE_TEST = 'true';
    expect(singleUsePilot()).toBe(true);
  });
});
