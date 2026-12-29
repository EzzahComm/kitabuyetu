/** Local PG and real Meta signature verification. No network or delivery. */
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: jest.fn() }));
jest.mock('@/lib/services/daraja.service', () => ({
  ...jest.requireActual('@/lib/services/daraja.service'),
  initiateB2B: jest.fn(),
  initiateB2C: jest.fn(),
}));
jest.mock('@/lib/queue/qstash', () => ({
  ...jest.requireActual('@/lib/queue/qstash'),
  triggerDisbursementWatchdog: jest.fn(),
  notifyDisbursementCallback: jest.fn(),
}));
jest.mock('@/lib/sms/trigger-engine', () => ({ emitBusinessEvent: jest.fn().mockResolvedValue({}) }));

import { persistGroupPaymentResult, replayGroupPaymentResults } from '@/lib/services/group-payment-results.service';
import { handleVendorPaymentResult } from '@/lib/services/settlement-callbacks.service';
import { createHmac, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { createTestGroup, addGroupOfficer, fundGroupCashAccount } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';
import { authHeaders, buildRequest } from './helpers/request';
import { GET, POST } from '@/app/api/v1/treasury/whatsapp-approvals/route';
import { POST as followUp } from '@/app/api/v1/webhooks/payment-operations/route';
import { POST as webhook } from '@/app/api/v1/webhooks/whatsapp/route';
import { POST as business } from '@/app/api/v1/mpesa/b2b/route';
import { vendorPaymentsService } from '@/lib/services/vendor-payments.service';
import { disbursementsService } from '@/lib/services/disbursements.service';
import { memberPayoutsService } from '@/lib/services/member-payouts.service';
import { settlementsService } from '@/lib/services/settlements.service';
import { initiateB2B, initiateB2C } from '@/lib/services/daraja.service';
import { sweepWhatsAppPayments, relayWhatsAppEvents } from '@/lib/services/whatsapp-payment-worker.service';

const path = '/api/v1/treasury/whatsapp-approvals';
const settings = {
  WHATSAPP_APP_SECRET: 'synthetic-only',
  WHATSAPP_PHONE_ID: 'test-id',
  WHATSAPP_BUSINESS_ID: 'test-business',
  WHATSAPP_INBOUND_ENABLED: 'true',
  WHATSAPP_PAYMENTS_ENABLED: 'true',
  WHATSAPP_PAYMENTS_NUMBER: '254700000000',
  COMMUNICATION_TEST_SENDER_ID: 'test-id',
  MPESA_ENV: 'sandbox',
  MPESA_SHORTCODE: '123456',
  MPESA_B2C_SHORTCODE: '654321',
  MPESA_B2C_SECURITY_CREDENTIAL: 'A'.repeat(342) + '==',
  MPESA_CONSUMER_KEY: 'synthetic',
  MPESA_CONSUMER_SECRET: 'synthetic',
  MPESA_CALLBACK_TOKEN: 'fixture-wa',
  MPESA_CALLBACK_BASE_URL: 'https://sandbox.invalid',
  VERCEL_ENV: 'preview',
  WHATSAPP_PAYMENTS_ZAPIER_HOOK: '',
};
type Actor = { groupId: string; userId: string; role: string; phone: string };
let chair: Actor, treasurer: Actor, other: Actor, memberId: string;
const original = process.env;
async function actor(groupId: string, userId: string, role: string): Promise<Actor> {
  const [{ phone }] = await rawQuery<{ phone: string }>('SELECT phone FROM members WHERE id=$1', [userId]);
  return { groupId, userId, role, phone };
}
beforeAll(async () => {
  process.env = { ...original, ...settings };
  Object.assign(env, settings);
  await resetDatabase();
  const { groupId, officerId } = await createTestGroup('chairperson');
  chair = await actor(groupId, officerId, 'chairperson');
  treasurer = await actor(groupId, await addGroupOfficer(groupId, officerId, 'treasurer'), 'treasurer');
  memberId = await addGroupOfficer(groupId, officerId, 'member');
  const second = await createTestGroup('chairperson');
  other = await actor(second.groupId, second.officerId, 'chairperson');
  await fundGroupCashAccount(groupId, 100000);
  await rawQuery("INSERT INTO private.wa_payment_groups(group_id,environment,enabled) VALUES ($1,'sandbox',true)", [
    groupId,
  ]);
});
afterAll(() => {
  process.env = original;
});
beforeEach(() => {
  for (const fn of [initiateB2B, initiateB2C])
    (fn as jest.Mock).mockReset().mockImplementation(async () => ({
      originatorConversationId: randomUUID(),
      conversationId: randomUUID(),
      responseCode: '0',
    }));
});
async function request(subject: string) {
  const [row] = await rawQuery<{
    id: string;
    reference: string;
    authorized_at: Date | null;
    rail: string;
    kind: string;
  }>('SELECT * FROM private.wa_payment_requests WHERE subject_id=$1', [subject]);
  expect(row).toBeDefined();
  return row;
}
function prepare(who: Actor, id: string) {
  return POST(buildRequest(path, { method: 'POST', headers: authHeaders(who), body: { id } }));
}
async function message(who: Actor, id: string) {
  const res = await prepare(who, id);
  const json = await res.json();
  expect([res.status, json.error]).toEqual([200, undefined]);
  const url = new URL(json.data.url);
  expect(url.origin).toBe('https://wa.me');
  return {
    id: 'wamid.' + randomUUID(),
    type: 'text',
    from: who.phone,
    timestamp: String(Math.floor(Date.now() / 1000)),
    text: { body: url.searchParams.get('text')! },
  };
}
async function receive(msg: unknown, secret = settings.WHATSAPP_APP_SECRET, phoneId = settings.WHATSAPP_PHONE_ID) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: settings.WHATSAPP_BUSINESS_ID,
        changes: [
          {
            field: 'messages',
            value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId }, messages: [msg] },
          },
        ],
      },
    ],
  });
  const res = await webhook(
    new NextRequest('https://test.invalid/api/v1/webhooks/whatsapp', {
      method: 'POST',
      headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') },
      body,
    }),
  );
  return res.ok ? (await res.json()).messages : res.status;
}
async function both(id: string) {
  const [a, b] = await Promise.all([message(chair, id), message(treasurer, id)]);
  expect(await Promise.all([receive(b), receive(a)])).toEqual([1, 1]);
}
const supplier = {
  amount: 200,
  payeeName: 'Test shop',
  payeeShortcode: '423456',
  payeeAccount: 'REF-123',
  channel: 'b2b' as const,
};
const vendor = () => vendorPaymentsService.initiate(chair, { ...supplier, idempotencyKey: randomUUID() });

it('takes the direct B2B endpoint through dual control and sends a till payment only once', async () => {
  const key = randomUUID();
  const create = () =>
    business(
      buildRequest('/api/v1/mpesa/b2b', {
        method: 'POST',
        headers: {
          ...authHeaders({ ...chair, permissions: ['payments.disburse', 'treasury.manage'] }),
          'Idempotency-Key': key,
        },
        body: {
          amount: 200,
          receiverShortcode: supplier.payeeShortcode,
          accountReference: supplier.payeeAccount,
          remarks: 'Test shop',
          commandId: 'BusinessBuyGoods',
        },
      }),
    );
  const result = await (await create()).json();
  expect(result.data?.status).toBe('pending_approval');
  const subject = result.data.id;
  expect((await (await create()).json()).data.id).toBe(subject);
  const { id } = await request(subject);
  expect((await prepare(other, id)).ok).toBe(false);
  await expect(vendorPaymentsService.approve(treasurer, subject)).rejects.toThrow(/WhatsApp/);
  await expect(rawQuery("UPDATE vendor_payments SET payee_account='new' WHERE id=$1", [subject])).rejects.toThrow(
    /changed/,
  );
  const a = await message(chair, id);
  expect(await receive(a, 'bad-signature')).toBe(401);
  expect(await receive(a, undefined, 'other-id')).toBe(0);
  expect(await receive({ ...a, from: treasurer.phone })).toBe(0);
  expect(await receive({ ...a, context: { forwarded: true } })).toBe(0);
  expect(await receive({ ...a, text: { body: a.text.body.replace('200', '300') } })).toBe(0);
  expect(await receive(a)).toBe(1);
  expect(await receive(a)).toBe(0);
  expect((await prepare(chair, id)).ok).toBe(false);
  await sweepWhatsAppPayments();
  expect(initiateB2B).not.toHaveBeenCalled();
  const pending = await (await GET(buildRequest(path, { headers: authHeaders(treasurer) }))).json();
  expect(pending.data).toContainEqual(
    expect.objectContaining({ confirmed: ['chairperson'], destination: '423456', command: 'BusinessBuyGoods' }),
  );
  const b = await message(treasurer, id);
  expect(await receive({ ...b, id: a.id })).toBe(0);
  expect(await receive(b)).toBe(1);
  await Promise.all([sweepWhatsAppPayments(), sweepWhatsAppPayments()]);
  expect(initiateB2B).toHaveBeenCalledTimes(1);
  expect(initiateB2B).toHaveBeenCalledWith(
    expect.objectContaining({
      receiverIdentifier: '2',
      commandId: 'BusinessBuyGoods',
      receiverShortcode: '423456',
      accountReference: 'REF-123',
    }),
  );
});
it('invalidates old challenges and stale sessions before PayBill authorization', async () => {
  const payment = await vendor();
  const { id } = await request(payment.id);
  const expired = await message(chair, id);
  await rawQuery("UPDATE private.wa_payment_challenges SET expires_at=now()-interval '1 minute' WHERE request_id=$1", [
    id,
  ]);
  expect(await receive(expired)).toBe(0);
  const replaced = await message(chair, id);
  const a = await message(chair, id);
  expect(await receive(replaced)).toBe(0);
  expect(await receive(a)).toBe(1);
  await rawQuery('UPDATE members SET session_version=session_version+1 WHERE id=$1', [chair.userId]);
  expect(await receive(await message(treasurer, id))).toBe(1);
  expect((await request(payment.id)).authorized_at).toBeNull();
  expect(await receive(await message(chair, id))).toBe(1);
  await sweepWhatsAppPayments();
  expect(initiateB2B).toHaveBeenCalledWith(
    expect.objectContaining({ receiverIdentifier: '4', commandId: 'BusinessPayBill' }),
  );
});
it('rejects an unmapped top-up and uses the approved asset and B2B command for a mapped one', async () => {
  const topup = () =>
    vendorPaymentsService.initiate(chair, { ...supplier, b2bCommand: 'B2CAccountTopUp', idempotencyKey: randomUUID() });
  await expect(topup()).rejects.toThrow(/Unverified/);
  await rawQuery(
    "UPDATE private.wa_payment_groups SET topup_shortcode='423456',topup_reference='REF-123',topup_asset_code=(SELECT account_code FROM accounts WHERE group_id=$1 AND type='asset' AND account_code NOT IN ('1001','1002') AND is_active LIMIT 1) WHERE group_id=$1",
    [chair.groupId],
  );
  const payment = await topup();
  expect(payment.expense_account_code).not.toBe('5001');
  await both((await request(payment.id)).id);
  await sweepWhatsAppPayments();
  expect(initiateB2B).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'B2CAccountTopUp' }));
});
it('keeps member payouts behind platform sign-off and refuses a different release environment', async () => {
  process.env.MPESA_B2C_SHORTCODE = '600000';
  process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS = chair.groupId;
  const payment = await memberPayoutsService
    .initiate(chair, {
      amount: 500,
      memberId,
      purpose: 'other',
      description: 'Emergency support',
      paymentMethod: 'mpesa',
      idempotencyKey: randomUUID(),
    })
    .finally(() => {
      delete process.env.MPESA_MEMBER_PAYOUT_SANDBOX_GROUP_IDS;
    });
  await both((await request(payment.id)).id);
  await sweepWhatsAppPayments();
  expect(initiateB2C).not.toHaveBeenCalled();
  expect(await rawQuery('SELECT status FROM disbursement_requests WHERE id=$1', [payment.id])).toEqual([
    { status: 'awaiting_platform' },
  ]);
  process.env.MPESA_ENV = 'production';
  try {
    await expect(memberPayoutsService.platformApprove(randomUUID(), payment.id)).rejects.toThrow(/original WhatsApp/);
  } finally {
    process.env.MPESA_ENV = 'sandbox';
  }
});
it('forces even small B2C payments to wait and cancels the challenge on rejection', async () => {
  const payment = await disbursementsService.initiateDisbursement(chair, {
    phone: '254700000111',
    amount: 200,
    occasion: 'Reimbursement',
    idempotencyKey: randomUUID(),
  });
  expect(payment.needsApproval).toBe(true);
  const a = await message(chair, (await request(payment.id)).id);
  await disbursementsService.reject(treasurer, payment.id, 'Cancelled by the group');
  expect(await receive(a)).toBe(0);
  expect(initiateB2C).not.toHaveBeenCalled();
});
it('approves a B2C vendor payment and holds ambiguous outcomes without retry', async () => {
  const payment = await vendorPaymentsService.initiate(chair, {
    channel: 'b2c',
    amount: 200,
    payeeName: 'Test',
    payeePhone: '254700000111',
    idempotencyKey: randomUUID(),
  });
  expect(await rawQuery('SELECT id FROM private.wa_payment_requests WHERE subject_id=$1', [payment.id])).toEqual([]);
  (initiateB2C as jest.Mock).mockRejectedValueOnce(new Error('lost response'));
  await vendorPaymentsService.approve(chair, payment.id);
  await sweepWhatsAppPayments();
  expect(initiateB2C).toHaveBeenCalledTimes(1);
  expect(await rawQuery('SELECT status FROM vendor_payments WHERE id=$1', [payment.id])).toEqual([
    { status: 'timed_out' },
  ]);
});
it('reserves settlement funds once after a lost response and an unchanged retry', async () => {
  const [{ id: bankAccountId }] = await rawQuery<{ id: string }>(
    "INSERT INTO group_bank_accounts(group_id,bank_name,shortcode,account_number,status) VALUES($1,'Test Bank','456789','A-1234','active') RETURNING id",
    [chair.groupId],
  );
  const input = { amount: 200, bankAccountId, idempotencyKey: randomUUID() };
  const reserved = async () =>
    (
      await rawQuery<{ amount: string }>("SELECT reserved_amount AS amount FROM lock_group_cash_account($1, '1001')", [
        chair.groupId,
      ])
    )[0].amount;
  const before = Number(await reserved());
  const first = await settlementsService.initiate(chair, input);
  const retry = await settlementsService.initiate(chair, input);
  expect(retry.id).toBe(first.id);
  expect(Number(await reserved())).toBe(before + 200);
  expect(initiateB2B).not.toHaveBeenCalled();
});

it('serializes concurrent settlement retries and records one reservation and audit entry', async () => {
  const [{ id: bankAccountId }] = await rawQuery<{ id: string }>(
    "INSERT INTO group_bank_accounts(group_id,bank_name,shortcode,account_number,status) VALUES($1,'Test Bank','456789','A-9876','active') RETURNING id",
    [chair.groupId],
  );
  const input = { amount: 215, bankAccountId, idempotencyKey: randomUUID() };
  const reserved = async () =>
    Number(
      (await rawQuery("SELECT reserved_amount FROM lock_group_cash_account($1, '1001')", [chair.groupId]))[0]
        .reserved_amount,
    );
  const before = await reserved();
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => settlementsService.initiate(chair, input)));
  expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
  const ids = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.id] : []));
  expect(new Set(ids).size).toBe(1);
  expect(await reserved()).toBe(before + 215);
  expect(
    await rawQuery("SELECT id FROM audit_logs WHERE group_id=$1 AND resource_id=$2 AND action='settlement.initiate'", [
      chair.groupId,
      ids[0],
    ]),
  ).toHaveLength(1);
  expect(initiateB2B).not.toHaveBeenCalled();
});

it('rejects changed settlement details or another officer reusing the same key', async () => {
  const [{ id: bankAccountId }] = await rawQuery<{ id: string }>(
    "INSERT INTO group_bank_accounts(group_id,bank_name,shortcode,account_number,status) VALUES($1,'Test Bank','456789','A-9877','active') RETURNING id",
    [chair.groupId],
  );
  const input = { amount: 250, bankAccountId, idempotencyKey: randomUUID(), notes: 'First' };
  const first = await settlementsService.initiate(chair, input);
  for (const change of [{ amount: 251 }, { bankAccountId: randomUUID() }, { notes: 'Second' }]) {
    await expect(settlementsService.initiate(chair, { ...input, ...change })).rejects.toMatchObject({
      statusCode: 409,
    });
  }
  await expect(settlementsService.initiate(treasurer, input)).rejects.toMatchObject({ statusCode: 409 });
  await expect(settlementsService.initiate(chair, input)).resolves.toMatchObject({ id: first.id });
  expect(initiateB2B).not.toHaveBeenCalled();
});

it('keeps the same settlement key independent across groups', async () => {
  await fundGroupCashAccount(other.groupId, 1000);
  const idempotencyKey = randomUUID();
  const create = async (actor: Actor) => {
    const [{ id: bankAccountId }] = await rawQuery<{ id: string }>(
      "INSERT INTO group_bank_accounts(group_id,bank_name,shortcode,account_number,status) VALUES($1,'Test Bank','456789','A-9878','active') RETURNING id",
      [actor.groupId],
    );
    const input = { amount: 200, bankAccountId, idempotencyKey };
    const row = await settlementsService.initiate(actor, input);
    expect(row.group_id).toBe(actor.groupId);
    await expect(settlementsService.initiate(actor, input)).resolves.toMatchObject({ id: row.id });
    return row.id;
  };
  const [first, second] = await Promise.all([create(chair), create(other)]);
  expect(first).not.toBe(second);
  expect(initiateB2B).not.toHaveBeenCalled();
});

it('freezes a settlement bank destination before releasing a B2B payment', async () => {
  const [{ id: bankAccountId }] = await rawQuery<{ id: string }>(
    "INSERT INTO group_bank_accounts(group_id,bank_name,shortcode,account_number,status) VALUES($1,'Test Bank','456789','A-1234','active') RETURNING id",
    [chair.groupId],
  );
  const payment = await settlementsService.initiate(chair, {
    amount: 200,
    bankAccountId,
    idempotencyKey: randomUUID(),
  });
  const { id } = await request(payment.id);
  await both(id);
  await rawQuery("UPDATE group_bank_accounts SET account_number='OTHER' WHERE id=$1", [bankAccountId]);
  await sweepWhatsAppPayments();
  expect(initiateB2B).not.toHaveBeenCalled();
  await rawQuery("UPDATE group_bank_accounts SET account_number='A-1234' WHERE id=$1", [bankAccountId]);
  await sweepWhatsAppPayments();
  expect(initiateB2B).toHaveBeenCalledWith(expect.objectContaining({ accountReference: 'A-1234' }));
});
it('sends only non-personal operations fields to the Zapier hook and never replays a claimed event', async () => {
  const payment = await vendor();
  const { reference } = await request(payment.id);
  const mock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('ok'));
  const old = process.env;
  process.env = {
    ...old,
    WHATSAPP_PAYMENTS_ZAPIER_HOOK: 'https://hooks.zapier.com/hooks/catch/fixture/test/',
    WHATSAPP_PAYMENTS_OPERATIONS_KEY: 'synthetic-signing-key-0000000000000',
    PLATFORM_CLICKUP_ENABLED: 'true',
    PLATFORM_SLACK_ENABLED: 'true',
    CLICKUP_FINANCE_LIST: '1234',
    CLICKUP_API_TOKEN: 'mock',
    CLICKUP_SPACE_ID: '9',
    KY_SLACK_BOT_TOKEN: 'mock',
    KY_SLACK_FINANCE_CHANNEL: 'C00000001',
  };
  try {
    await relayWhatsAppEvents('sandbox');
    await relayWhatsAppEvents('sandbox');
    const sent = mock.mock.calls.map(([, opts]) => JSON.parse(String(opts?.body)));
    expect(sent.filter((s) => s.reference === reference)).toEqual([
      {
        event_id: expect.any(String),
        expires: expect.stringMatching(/^\d{10}$/),
        clickup_proof: expect.stringMatching(/^[a-f0-9]{64}$/),
        slack_proof: expect.stringMatching(/^[a-f0-9]{64}$/),
        source: 'kitabu_yetu_payments_v1',
        reference,
        stage: 'requested',
        rail: 'B2B',
        kind: 'vendor',
        environment: 'sandbox',
      },
    ]);
    expect(new Set(sent.map((s) => s.event_id)).size).toBe(sent.length);
    const e = sent.find((s) => s.reference === reference);
    const deliver = (destination: string, proof: string) =>
      followUp(
        buildRequest('/api/v1/webhooks/payment-operations', {
          method: 'POST',
          body: { destination, proof, event_id: e.event_id, expires: e.expires },
        }),
      );
    const posts: string[] = [];
    let shared = true;
    mock.mockImplementation(async (url, opts) => {
      const u = String(url);
      if (u.endsWith('auth.test')) return Response.json({ ok: true, team_id: 'T0B5VQL6ETV' });
      if (u.includes('conversations.info'))
        return Response.json({
          ok: true,
          channel: {
            id: 'C00000001',
            is_private: true,
            is_member: true,
            is_archived: false,
            is_shared: shared,
            is_ext_shared: false,
          },
        });
      if (u.includes('/team/')) return Response.json({ spaces: [{ id: '9', name: 'Kitabu Yetu', private: true }] });
      if (u.endsWith('/list/1234'))
        return Response.json({ name: 'Finance & Operations', space: { id: '9' }, archived: false });
      if (opts?.method !== 'POST') throw new Error('Unexpected request');
      posts.push(String(opts.body));
      if (u.endsWith('/list/1234/task')) return Response.json({ id: 'task-' + e.event_id });
      if (u.endsWith('chat.postMessage')) return Response.json({ ok: true, channel: 'C00000001', ts: '999.001' });
      throw new Error('Unexpected destination');
    });
    expect((await deliver('clickup', e.slack_proof)).status).toBe(403);
    expect((await deliver('slack', e.slack_proof)).status).toBe(503);
    expect(posts).toHaveLength(0);
    shared = false;
    for (let i = 0; i < 2; i++) {
      expect((await deliver('clickup', e.clickup_proof)).status).toBe(200);
      expect((await deliver('slack', e.slack_proof)).status).toBe(200);
    }
    expect(posts).toHaveLength(2);
    for (const body of posts) {
      expect(body).toContain(reference);
      expect(body).not.toContain(supplier.payeeAccount);
      expect(body).not.toContain(supplier.payeeShortcode);
      expect(body).not.toContain(e.slack_proof);
    }
    expect(initiateB2B).not.toHaveBeenCalled();
  } finally {
    mock.mockRestore();
    process.env = old;
  }
});

it('requires the secretary for a campaign before the platform can sign off', async () => {
  const secretary = await addGroupOfficer(chair.groupId, chair.userId, 'secretary');
  const [campaign] = await rawQuery<{ id: string }>(
    `INSERT INTO campaigns(group_id,title,slug,account_code,story,target_amount,status,created_by,reviewed_by,reviewed_at)
    VALUES ($1,'Water','water-wa','CH123456','Story',50000,'active',$2,$2,now()) RETURNING id`,
    [chair.groupId, chair.userId],
  );
  const [payment] = await rawQuery<{ id: string }>(
    `INSERT INTO campaign_withdrawals
     (campaign_id,group_id,payout_method,payout_phone,gross_amount,platform_fee_pct,platform_fee_amount,mpesa_charge_amount,net_amount,status,requested_by,requested_by_role)
     VALUES ($1,$2,'phone','254712345678',1000,4,40,33,927,'pending_approval',$3,'chairperson') RETURNING id`,
    [campaign.id, chair.groupId, chair.userId],
  );
  await both((await request(payment.id)).id);
  expect(await rawQuery('SELECT status FROM campaign_withdrawals WHERE id=$1', [payment.id])).toEqual([
    { status: 'pending_approval' },
  ]);
  await rawQuery(
    `INSERT INTO settlement_approvals(subject_type,subject_id,group_id,approver_id,approver_kind,decision,approver_role)
    VALUES('campaign_withdrawal',$1,$2,$3,'officer','approved','secretary')`,
    [payment.id, chair.groupId, secretary],
  );
  await rawQuery("UPDATE campaign_withdrawals SET status='awaiting_platform' WHERE id=$1", [payment.id]);
  await sweepWhatsAppPayments();
  expect(initiateB2C).not.toHaveBeenCalled();
});

it('recovers an early B2B callback once and requires both IDs, amount, receipt and the correct rail', async () => {
  const payment = await vendor();
  await both((await request(payment.id)).id);
  const orig = randomUUID(),
    conv = randomUUID(),
    ip = '196.201.214.200';
  const result = {
    OriginatorConversationID: orig,
    ConversationID: conv,
    ResultCode: 0,
    TransactionID: randomUUID(),
    ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 200 }] },
  };
  (initiateB2B as jest.Mock).mockImplementationOnce(async () => {
    await persistGroupPaymentResult('b2b', 'result', { Result: result }, ip);
    await handleVendorPaymentResult({ Result: result }, ip, 'b2b');
    return { originatorConversationId: orig, conversationId: conv, responseCode: '0' };
  });
  await sweepWhatsAppPayments();
  for (const override of [
    { ConversationID: 'unmatched' },
    { TransactionID: '' },
    { ResultCode: undefined },
    { ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 201 }] } },
  ]) {
    await handleVendorPaymentResult({ Result: { ...result, ...override } }, ip, 'b2b');
  }
  await handleVendorPaymentResult({ Result: result }, ip, 'b2c');
  expect(await rawQuery('SELECT status FROM vendor_payments WHERE id=$1', [payment.id])).toEqual([
    { status: 'processing' },
  ]);
  await rawQuery("UPDATE vendor_payments SET status='timed_out' WHERE id=$1", [payment.id]);
  await replayGroupPaymentResults();
  await handleVendorPaymentResult({ Result: result }, ip, 'b2b');
  expect(await rawQuery('SELECT status,journal_entry_id FROM vendor_payments WHERE id=$1', [payment.id])).toEqual([
    { status: 'completed', journal_entry_id: expect.any(String) },
  ]);
  expect(
    await rawQuery('SELECT receipt FROM private.group_payment_receipts WHERE subject_id=$1', [payment.id]),
  ).toEqual([{ receipt: result.TransactionID }]);
  expect(initiateB2B).toHaveBeenCalledTimes(1);
});

it('pausing an enrolled group blocks fresh requests and existing confirmations', async () => {
  const payment = await vendor();
  const a = await message(chair, (await request(payment.id)).id);
  await rawQuery('UPDATE private.wa_payment_groups SET enabled=false WHERE group_id=$1', [chair.groupId]);
  try {
    expect(await receive(a)).toBe(0);
    await expect(vendor()).rejects.toThrow(/paused/);
  } finally {
    await rawQuery('UPDATE private.wa_payment_groups SET enabled=true WHERE group_id=$1', [chair.groupId]);
  }
});

it('holds a general B2C disbursement until both officers confirm and records one provider submission', async () => {
  const payment = await disbursementsService.initiateDisbursement(chair, {
    phone: '254700000111',
    amount: 200,
    occasion: 'Reimbursement',
    idempotencyKey: randomUUID(),
  });
  const { id } = await request(payment.id);
  await both(id);
  await sweepWhatsAppPayments();
  await sweepWhatsAppPayments();
  expect(initiateB2C).toHaveBeenCalledTimes(1);
  expect(
    await rawQuery('SELECT amount FROM mpesa_b2c_transactions WHERE disbursement_request_id=$1', [payment.id]),
  ).toEqual([{ amount: '200.00' }]);
});

it('requires a new confirmation after the first officer’s 30 minute window and blocks disabled senders', async () => {
  const payment = await vendor();
  const { id } = await request(payment.id);
  const a = await message(chair, id);
  process.env.COMMUNICATION_TEST_SENDER_ID = 'different';
  try {
    expect(await receive(a)).toBe(0);
  } finally {
    process.env.COMMUNICATION_TEST_SENDER_ID = settings.COMMUNICATION_TEST_SENDER_ID;
  }
  expect(await receive(a)).toBe(1);
  await rawQuery(
    "UPDATE private.wa_payment_challenges SET consumed_at=now()-interval '31 minutes' WHERE request_id=$1",
    [id],
  );
  expect(await receive(await message(treasurer, id))).toBe(1);
  expect((await request(payment.id)).authorized_at).toBeNull();
  expect(initiateB2B).not.toHaveBeenCalled();
});

it('keeps an incomplete B2B acknowledgement on hold without a second dispatch', async () => {
  const payment = await vendor();
  await both((await request(payment.id)).id);
  (initiateB2B as jest.Mock).mockResolvedValueOnce({ responseCode: '0', originatorConversationId: randomUUID() });
  await sweepWhatsAppPayments();
  await sweepWhatsAppPayments();
  expect(initiateB2B).toHaveBeenCalledTimes(1);
  expect(await rawQuery('SELECT status FROM vendor_payments WHERE id=$1', [payment.id])).toEqual([
    { status: 'timed_out' },
  ]);
});

it('reconciles a B2C transfer once after coverage expires in flight', async () => {
  const payment = await vendorPaymentsService.initiate(chair, {
    channel: 'b2c',
    amount: 500,
    payeeName: 'Sandbox',
    payeePhone: '254700000111',
    idempotencyKey: randomUUID(),
  });
  expect(await rawQuery('SELECT id FROM private.wa_payment_requests WHERE subject_id=$1', [payment.id])).toEqual([]);
  const orig = randomUUID(),
    conv = randomUUID(),
    ip = '196.201.214.200';
  (initiateB2C as jest.Mock).mockResolvedValueOnce({
    originatorConversationId: orig,
    conversationId: conv,
    responseCode: '0',
  });
  await vendorPaymentsService.approve(chair, payment.id);
  expect(initiateB2C).toHaveBeenCalledTimes(1);
  const body = {
    Result: {
      OriginatorConversationID: orig,
      ConversationID: conv,
      ResultCode: 0,
      TransactionID: randomUUID(),
      ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 500 }] },
    },
  };
  await rawQuery("UPDATE subscriptions SET expires_at=now() WHERE group_id=$1 AND product='kitabu_yetu'", [
    chair.groupId,
  ]);
  try {
    await persistGroupPaymentResult('b2c', 'result', body, ip);
    await replayGroupPaymentResults();
    await handleVendorPaymentResult(body, ip, 'b2c');
    expect(await rawQuery('SELECT status,journal_entry_id FROM vendor_payments WHERE id=$1', [payment.id])).toEqual([
      { status: 'completed', journal_entry_id: expect.any(String) },
    ]);
    expect(
      await rawQuery('SELECT receipt FROM private.group_payment_receipts WHERE subject_id=$1', [payment.id]),
    ).toEqual([{ receipt: body.Result.TransactionID }]);
    expect(initiateB2C).toHaveBeenCalledTimes(1);
  } finally {
    await rawQuery("UPDATE subscriptions SET expires_at=NULL WHERE group_id=$1 AND product='kitabu_yetu'", [
      chair.groupId,
    ]);
  }
});

it('blocks an outstanding WhatsApp challenge and queued payout when an active plan lapses', async () => {
  const pending = await vendor();
  const pendingId = (await request(pending.id)).id;
  const reply = await message(chair, pendingId);
  const queued = await vendor();
  await both((await request(queued.id)).id);
  await rawQuery("UPDATE subscriptions SET expires_at=now() WHERE group_id=$1 AND product='kitabu_yetu'", [
    chair.groupId,
  ]);
  try {
    expect((await prepare(treasurer, pendingId)).status).toBe(402);
    expect(await receive(reply)).toBe(0);
    await sweepWhatsAppPayments();
    const { dispatchVendorPayment } = await import('@/lib/services/vendor-payments.service');
    await dispatchVendorPayment(queued.id);
    expect(initiateB2B).not.toHaveBeenCalled();
    expect(await rawQuery('SELECT status FROM vendor_payments WHERE id=$1', [queued.id])).toEqual([
      { status: 'approved' },
    ]);
  } finally {
    await rawQuery("UPDATE subscriptions SET expires_at=NULL WHERE group_id=$1 AND product='kitabu_yetu'", [
      chair.groupId,
    ]);
  }
});

it.each(['b2c', 'b2b', 'pochi'] as const)(
  'Treasury %s enforces KES 100 and posts one journal after two identical results',
  async (method) => {
    const channel = method === 'b2b' ? 'b2b' : 'b2c';
    const { groupId, officerId } = await createTestGroup('chairperson');
    const maker = await actor(groupId, officerId, 'chairperson');
    const checker = await actor(groupId, await addGroupOfficer(groupId, officerId, 'treasurer'), 'treasurer');
    await fundGroupCashAccount(groupId, 1000);
    const input = {
      ...(channel === 'b2b'
        ? supplier
        : {
            channel: 'b2c' as const,
            payToPochi: method === 'pochi',
            payeeName: 'Fixture',
            payeePhone: '254700000111',
          }),
      idempotencyKey: randomUUID(),
      amount: 100,
    };
    for (const amount of [50, 99, 100.5])
      await expect(vendorPaymentsService.initiate(maker, { ...input, amount })).rejects.toThrow();
    try {
      delete process.env.MPESA_CALLBACK_TOKEN;
      await expect(vendorPaymentsService.initiate(maker, input)).rejects.toThrow(/callback/);
      expect(await rawQuery('SELECT id FROM vendor_payments WHERE group_id=$1', [groupId])).toEqual([]);
    } finally {
      process.env.MPESA_CALLBACK_TOKEN = settings.MPESA_CALLBACK_TOKEN;
    }
    const row = await vendorPaymentsService.initiate(maker, input);
    expect(row.pay_to_pochi).toBe(method === 'pochi');
    expect((await vendorPaymentsService.initiate(maker, input)).id).toBe(row.id);
    if (channel === 'b2b') await expect(vendorPaymentsService.approve(maker, row.id)).rejects.toThrow(/initiator/);
    else {
      await expect(vendorPaymentsService.approve(checker, row.id)).rejects.toThrow(/chairperson/);
      await expect(
        vendorPaymentsService.initiate(maker, { ...input, idempotencyKey: randomUUID(), amount: 10000 }),
      ).rejects.toThrow(/Kitabu Yetu/);
    }
    const send = channel === 'b2b' ? initiateB2B : initiateB2C;
    expect(send).not.toHaveBeenCalled();
    const orig = randomUUID(),
      conv = randomUUID();
    (send as jest.Mock).mockResolvedValueOnce({
      originatorConversationId: orig,
      conversationId: conv,
      responseCode: '0',
    });
    expect((await vendorPaymentsService.approve(channel === 'b2c' ? maker : checker, row.id)).status).toBe(
      'processing',
    );
    expect(send).toHaveBeenCalledTimes(1);
    if (channel === 'b2c') {
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ commandId: method === 'pochi' ? 'BusinessPayToPochi' : 'BusinessPayment' }),
      );
    }
    const body = {
      Result: {
        OriginatorConversationID: orig,
        ConversationID: conv,
        ResultCode: 0,
        TransactionID: randomUUID(),
        ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 100 }] },
      },
    };
    const deliver = () => handleVendorPaymentResult(body, '196.201.214.200', channel);
    await deliver();
    const settled = await vendorPaymentsService.getById(maker, row.id);
    expect(settled).toMatchObject({
      status: 'completed',
      journal_entry_id: expect.any(String),
      platform_fee: channel === 'b2b' ? '3.00' : '0.00',
    });
    await deliver();
    expect((await vendorPaymentsService.getById(maker, row.id)).journal_entry_id).toBe(settled.journal_entry_id);
    expect(
      await rawQuery("SELECT reserved_amount::numeric::float8 AS held FROM lock_group_cash_account($1,'1001')", [
        groupId,
      ]),
    ).toEqual([{ held: 0 }]);
  },
);
