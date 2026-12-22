import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';

const mockQuery = jest.fn();
const mockEnv = {
  WHATSAPP_APP_SECRET: 'test-app-secret',
  WHATSAPP_BUSINESS_ID: 'waba',
  WHATSAPP_PHONE_ID: 'sender',
  WHATSAPP_VERIFY_TOKEN: 'verification-token',
};
jest.mock('@/lib/db', () => ({ pool: { query: (...args: unknown[]) => mockQuery(...args) } }));
jest.mock('@/lib/env', () => ({
  get env() {
    return mockEnv;
  },
}));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));

import { GET, POST } from '@/app/api/v1/webhooks/whatsapp/route';

const endpoint = 'https://example.test/api/v1/webhooks/whatsapp';
const delivery = { id: 'wamid.outbound', status: 'delivered', timestamp: '1796745600', recipient_id: '254712345678' };

function callback(business = 'waba', phone = 'sender', statuses: unknown[] = [delivery]) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: business,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: phone },
              statuses,
              messages: [{ id: 'wamid.inbound', from: '254712345678', text: { body: 'private message' } }],
            },
          },
        ],
      },
    ],
  };
}

function signed(body: string, signedBody = body) {
  const digest = createHmac('sha256', 'test-app-secret').update(signedBody).digest('hex');
  return new NextRequest(endpoint, { method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${digest}` } });
}

beforeEach(() => {
  mockQuery.mockReset().mockResolvedValue({ rowCount: 1 });
  mockEnv.WHATSAPP_APP_SECRET = 'test-app-secret';
});

it('returns the challenge only for the expected verification token', async () => {
  const request = new NextRequest(
    endpoint + '?hub.mode=subscribe&hub.verify_token=verification-token&hub.challenge=42',
  );
  expect(await (await GET(request)).text()).toBe('42');
  expect(
    (await GET(new NextRequest(endpoint + '?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42'))).status,
  ).toBe(403);
});

it('rejects missing config, missing signatures and modified signed bodies before touching the database', async () => {
  const body = JSON.stringify(callback());
  expect((await POST(signed(body, body + '\n'))).status).toBe(401);
  expect((await POST(new NextRequest(endpoint, { method: 'POST', body }))).status).toBe(401);
  mockEnv.WHATSAPP_APP_SECRET = '';
  expect((await POST(signed(body))).status).toBe(503);
  expect(mockQuery).not.toHaveBeenCalled();
});

it('ignores other Meta accounts, sender numbers and inbound messages', async () => {
  for (const event of [callback('another'), callback('waba', 'another'), callback('waba', 'sender', [])]) {
    const response = await POST(signed(JSON.stringify(event)));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ messages: 0, statuses: 0 });
  }
  expect(mockQuery).not.toHaveBeenCalled();
});

it('passes only valid delivery metadata to the database', async () => {
  const response = await POST(signed(JSON.stringify(callback('waba', 'sender', [{}, delivery]))));
  expect(response.status).toBe(200);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][1]).toEqual(['wamid.outbound', '254712345678', 'delivered', 1796745600, null]);
});

it('returns a retryable response when persistence fails', async () => {
  mockQuery.mockRejectedValue(new Error('database unavailable'));
  expect((await POST(signed(JSON.stringify(callback())))).status).toBe(503);
});

it('accepts a signed callback at the byte limit and rejects larger bodies', async () => {
  const envelope = JSON.stringify(callback('waba', 'sender', []));
  const body = envelope + ' '.repeat(3_000_000 - Buffer.byteLength(envelope));
  expect((await POST(signed(body))).status).toBe(200);
  expect((await POST(signed(body + ' '))).status).toBe(413);
  expect(mockQuery).not.toHaveBeenCalled();
});

const mockStop = jest.fn();
const mockStatus = jest.fn();
jest.mock('@/lib/services/enterprise-whatsapp', () => ({
  stopLifecycle: (message: unknown) => mockStop(message),
  lifecycleStatus: (event: unknown) => mockStatus(event),
}));
it('routes signed platform statuses outside the wallet and accepts opt-outs while outbound sends are paused', async () => {
  const previous = process.env;
  process.env = { ...previous, WHATSAPP_LIFECYCLE_ENABLED: 'true', WHATSAPP_LIFECYCLE_SENDS: 'false' };
  try {
    const envelope = callback();
    envelope.entry[0].changes[0].value.messages[0].text.body = 'STOP';
    const body = JSON.stringify(envelope);
    mockStatus.mockResolvedValue(true);
    expect((await POST(signed(body, body + 'x'))).status).toBe(401);
    expect(mockStop).not.toHaveBeenCalled();
    expect((await POST(signed(body))).status).toBe(200);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockStatus).toHaveBeenCalledTimes(1);
    expect(mockQuery).not.toHaveBeenCalled();
    mockStop.mockRejectedValueOnce(new Error('Unavailable'));
    expect((await POST(signed(body))).status).toBe(503);
  } finally {
    process.env = previous;
  }
});

const mockInbound = jest.fn();
const mockSupport = jest.fn();
jest.mock('@/lib/communications/settlement', () => ({ inbound: (...args: unknown[]) => mockInbound(...args) }));
jest.mock('@/lib/services/platform-clickup', () => ({ queueSupport: (msg: unknown) => mockSupport(msg) }));

describe('batched opt-outs', () => {
  const saved = process.env;
  beforeEach(() => {
    process.env = {
      ...saved,
      WHATSAPP_INBOUND_ENABLED: 'true',
      WHATSAPP_LIFECYCLE_ENABLED: 'true',
      WHATSAPP_PAYMENTS_ENABLED: 'false',
      PLATFORM_CLICKUP_ENABLED: 'true',
      CLICKUP_SUPPORT: 'true',
    };
    mockInbound.mockReset();
    mockStop.mockReset();
    mockSupport.mockReset();
  });
  afterEach(() => {
    process.env = saved;
  });
  function batch() {
    const data = callback('waba', 'sender', []);
    const change = data.entry[0].changes[0];
    change.value.messages[0].text.body = 'help';
    const opt = { ...change.value.messages[0], id: 'opt', type: 'text', text: { body: 'ACHA' } };
    data.entry[0].changes.push({ ...change, value: { ...change.value, messages: [opt, { ...opt, id: 'second' }] } });
    return JSON.stringify(data);
  }
  it('processes later opt-outs before an unavailable support adapter', async () => {
    mockSupport.mockRejectedValueOnce(new Error('offline'));
    expect((await POST(signed(batch()))).status).toBe(503);
    expect(mockInbound.mock.calls.map(([m]) => m.id)).toEqual(['opt', 'second']);
    expect(mockStop).toHaveBeenCalledTimes(2);
    expect(mockStop.mock.invocationCallOrder[1]).toBeLessThan(mockSupport.mock.invocationCallOrder[0]);
  });
  it.each(['group', 'platform'])('continues independent revocations when %s storage fails', async (scope) => {
    (scope === 'group' ? mockInbound : mockStop).mockRejectedValueOnce(new Error('offline'));
    expect((await POST(signed(batch()))).status).toBe(503);
    expect(mockInbound).toHaveBeenCalledTimes(2);
    expect(mockStop).toHaveBeenCalledTimes(2);
    expect(mockSupport).not.toHaveBeenCalled();
  });
  it('isolates foreign senders and keeps stop commands out of support', async () => {
    const data = JSON.parse(batch());
    data.entry[0].changes.push({
      ...data.entry[0].changes[1],
      value: { ...data.entry[0].changes[1].value, metadata: { phone_number_id: 'other' } },
    });
    expect((await POST(signed(JSON.stringify(data)))).status).toBe(200);
    expect(mockSupport).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalledTimes(2);
    expect(mockInbound).toHaveBeenCalledTimes(3);
  });
});
