import { createHmac, randomUUID } from 'node:crypto';
import { withAdminDb } from '@/lib/db';
import { createTestGroup, addGroupOfficer, createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import {
  preferences,
  wallet,
  budget,
  overview,
  sponsor,
  statementPage,
  recipientPage,
} from '@/lib/communications/wallet';
import { quote, reserve, saveDraft } from '@/lib/communications/quotes';
import { recordEnterpriseReceipt } from '@/lib/services/enterprise-billing.service';
import { startTopup, fulfillTopup } from '@/lib/communications/topups';
import { recordStatus, inbound, type Status } from '@/lib/communications/settlement';
import { cancel, dispatchOne } from '@/lib/communications/worker';
import { initiateStkPush, queryStkStatus } from '@/lib/services/daraja.service';
import { sendApprovedTemplate } from '@/lib/integrations/whatsapp-client';

jest.mock('@/lib/env', () => ({
  env: {
    ...jest.requireActual('@/lib/env').env,
    WHATSAPP_APP_SECRET: 'synthetic-only',
    WHATSAPP_BUSINESS_ID: 'test-business',
    WHATSAPP_PHONE_ID: 'test-phone',
    MPESA_ENV: 'sandbox',
  },
}));
jest.mock('@/lib/integrations/whatsapp-client', () => ({
  isWhatsAppConfigured: () => true,
  sendApprovedTemplate: jest.fn(),
}));
jest.mock('@/lib/services/daraja.service', () => ({
  ...jest.requireActual('@/lib/services/daraja.service'),
  initiateStkPush: jest.fn(),
  queryStkStatus: jest.fn(),
}));
const rules = {
  currency: 'USD',
  providerMicros: 4000,
  fxVersion: 'fixture',
  kesMicrosPerUnit: 130000000,
  maximumCents: 125,
  method: 'fixed_price',
  value: 100,
  source: 'synthetic',
};
const run = withAdminDb;
beforeEach(async () => {
  await resetDatabase();
  jest.clearAllMocks();
  Object.assign(process.env, {
    COMMUNICATION_APPROVED_SENDER_ID: 'test-phone',
    COMMUNICATION_TEST_SENDER_ID: 'test-phone',
    COMMUNICATION_WALLET_ENABLED: 'true',
    COMMUNICATION_BILLING_ENABLED: 'true',
    COMMUNICATION_PRICING_ENABLED: 'true',
    COMMUNICATION_TOPUPS_ENABLED: 'true',
    MPESA_CALLBACK_TOKEN: 'fixture',
    WHATSAPP_BILLING_ENABLED: 'true',
    WHATSAPP_TEMPLATE_SENDS_ENABLED: 'true',
    COMMUNICATION_SPONSORSHIP_ENABLED: 'true',
  });
  jest
    .mocked(sendApprovedTemplate)
    .mockImplementation(async (input) => ({ status: 'accepted', id: 'wamid.' + input.intent }));
});
async function setup(count = 1, variables: string[] = []) {
  const { groupId, officerId: userId } = await createTestGroup('chairperson');
  process.env.COMMUNICATION_PILOT_IDS = groupId;
  const ctx = { groupId, userId, role: 'chairperson' };
  const memberIds = [userId];
  for (let n = 1; n < count; n++) memberIds.push(await addGroupOfficer(groupId, userId, 'member'));
  await rawQuery('update members set notify_whatsapp=true where id=any($1::uuid[])', [memberIds]);
  await rawQuery(
    `insert into communications.consents(group_id,member_id,phone,category,allowed,source) select $1,id,regexp_replace(phone,'^\\+',''),'utility',true,'fixture' from members where id=any($2::uuid[])`,
    [groupId, memberIds],
  );
  const [t] = await rawQuery<{ id: string }>(
    `insert into communications.templates(group_id,provider_id,business_id,sender_id,name,language,version,category,purpose,body,approved_by,verified_at,variables)
 values($1,'fixture','test-business','test-phone','receipt','en',1,'utility','receipts',$3,$2,now(),$4) returning id`,
    [groupId, userId, ['Received', ...variables.map((_, i) => '{{' + (i + 1) + '}}')].join(' '), variables],
  );
  await rawQuery(
    `insert into communications.rates(version,category,rules,verified,approved_by,effective_at,expires_at) values($1,'utility',$2,true,$3,now()-interval '1 day',now()+interval '1 day')`,
    [randomUUID(), rules, userId],
  );
  const w = await run((db) => wallet(db, ctx, 'view'));
  const p = { memberIds, templateId: t.id, parameters: [] };
  return { ctx, w, p };
}

async function prompt(
  ctx: Awaited<ReturnType<typeof setup>>['ctx'],
  receipt = 'R' + randomUUID().slice(0, 8).toUpperCase(),
) {
  const checkoutRequestId = randomUUID(),
    merchantRequestId = randomUUID();
  jest.mocked(initiateStkPush).mockResolvedValue({
    responseCode: '0',
    checkoutRequestId,
    merchantRequestId,
    responseDescription: '',
    customerMessage: '',
  });
  jest.mocked(queryStkStatus).mockResolvedValue({
    responseCode: '0',
    checkoutRequestId,
    merchantRequestId,
    responseDescription: '',
    resultCode: '0',
    resultDesc: '',
  });
  const input = { phone: '0712345678', kes: 100, requestId: randomUUID() };
  const a = await startTopup(ctx, input);
  const cb = {
    CheckoutRequestID: checkoutRequestId,
    MerchantRequestID: merchantRequestId,
    ResultCode: 0,
    ResultDesc: '',
    CallbackMetadata: {
      Item: [
        { Name: 'Amount', Value: '100.00' },
        { Name: 'PhoneNumber', Value: '254712345678' },
        { Name: 'MpesaReceiptNumber', Value: receipt },
      ],
    },
  };
  return { id: a.id, cb, input };
}
async function fund(ctx: Awaited<ReturnType<typeof setup>>['ctx']) {
  const { id, cb } = await prompt(ctx);
  await Promise.all([fulfillTopup(id, cb), fulfillTopup(id, cb)]);
}
const balance = async (id: string) =>
  (await rawQuery('select available,reserved from communications.wallets where id=$1', [id]))[0];
const status = (event: Status) => recordStatus(event, 'test-business', 'test-phone');
it('filters statement dates as inclusive Nairobi days and rejects invalid ranges', async () => {
  const { ctx } = await setup();
  await fund(ctx);
  const [credit] = await rawQuery<{ day: string; previous: string; following: string }>(
    `select d::text as day,(d-1)::text as previous,(d+1)::text as following
      from (select (created_at at time zone 'Africa/Nairobi')::date d from communications.ledger where kind='credit') dates`,
  );
  const page = (filters: string) =>
    run(async (db) => {
      await db.query("SET LOCAL TIME ZONE 'America/Los_Angeles'");
      return statementPage(db, ctx, new URLSearchParams(filters));
    });
  const range = 'from=' + credit.day + '&to=' + credit.day;
  const result = await page(range + '&kind=credit');
  expect(result.items).toHaveLength(1);
  const [owner] = await rawQuery(
    'select g.name,w.id from groups g join communications.wallets w on w.group_id=g.id where g.id=$1',
    [ctx.groupId],
  );
  expect(result).toMatchObject({ walletId: owner.id, ownerName: owner.name });
  expect((await page(range + '&kind=refund')).items).toEqual([]);
  expect((await page('to=' + credit.previous)).items).toEqual([]);
  expect((await page('from=' + credit.following)).items).toEqual([]);
  await expect(page('from=2026-02-29')).rejects.toThrow();
  await expect(page('from=' + credit.following + '&to=' + credit.day)).rejects.toThrow('Start date');
});

it('credits twice, authorizes 140, settles 135, releases 5 and survives replay', async () => {
  const { ctx, w, p } = await setup(140);
  await fund(ctx);
  await fund(ctx);
  expect(await balance(w.id)).toEqual({ available: '20000', reserved: '0' });
  const q = await run((db) => quote(db, ctx, p));
  expect(q.total).toBe('14000');
  const confirm = () => run((db) => reserve(db, ctx, { quoteId: q.id }));
  expect((await Promise.all([confirm(), confirm()])).filter((r) => r.duplicate)).toHaveLength(1);
  expect(await balance(w.id)).toEqual({ available: '6000', reserved: '14000' });
  while (await dispatchOne()) {
    /* drain local mock */
  }
  expect(sendApprovedTemplate).toHaveBeenCalledTimes(140);
  const events = (
    await rawQuery<{ provider_id: string; to_phone: string }>(
      'select provider_id,to_phone from communications.intents i join whatsapp_messages m on m.id=i.message_id',
    )
  ).map(({ provider_id, to_phone }, n): Status => ({
    id: provider_id,
    recipient_id: to_phone,
    timestamp: '1796745600',
    status: n < 135 ? 'delivered' : 'failed',
    pricing: n < 135 ? { category: 'utility', type: 'regular' } : undefined,
  }));
  for (let pass = 0; pass < 2; pass++) {
    for (const event of events) await status(event);
    expect(await balance(w.id)).toEqual({ available: '6500', reserved: '0' });
    const [totals] = await rawQuery(
      `select sum(mills) filter(where credit='revenue') revenue,sum(mills) filter(where debit='delivery_expense') cost,sum(case when credit='revenue' then mills when debit='delivery_expense' then -mills end) profit from communications.postings`,
    );
    expect(totals).toEqual({ revenue: '135000', cost: '70200', profit: '64800' });
    expect(
      await rawQuery(
        `select * from communications.reconciliation where available_difference<>0 or reserved_difference<>0 or promotional_difference<>0`,
      ),
    ).toHaveLength(0);
  }
  expect((await run((db) => overview(db, ctx))).stats.spent).toBe('13500');
  const filters = new URLSearchParams('kind=charge&from=2000-01-01&to=2099-12-31');
  const ids = new Set<string>();
  for (const count of [50, 50, 35]) {
    const page = await run((db) => statementPage(db, ctx, filters));
    expect(page.items).toHaveLength(count);
    for (const item of page.items) {
      expect(item.kind).toBe('charge');
      ids.add(item.id);
    }
    if (page.next) filters.set('before', page.next);
    else expect(count).toBe(35);
  }
  expect(ids.size).toBe(135);
  await expect(rawQuery('delete from communications.ledger')).rejects.toThrow('Immutable');
}, 120000);
it('isolates members, rejects price tampering, revalidates consent and serializes competing budget claims', async () => {
  const { ctx, p, w } = await setup();
  await fund(ctx);
  await expect(run((db) => wallet(db, { ...ctx, groupId: randomUUID() }, 'view'))).rejects.toThrow();
  await expect(run((db) => quote(db, ctx, { ...p, unit: 1 }))).rejects.toThrow();
  await run((db) => budget(db, ctx, { daily: 100, monthly: 200, preferred: 10000, threshold: 1000 }));
  const make = () => run((db) => quote(db, ctx, p));
  const first = await make();
  const hold = (quoteId: string) => run((db) => reserve(db, ctx, { quoteId }));
  await run((db) => preferences(db, ctx, { category: 'utility', allowed: false }));
  await expect(hold(first.id)).rejects.toThrow('Eligibility');
  await run((db) => preferences(db, ctx, { category: 'utility', allowed: true }));
  const ids = [(await make()).id, (await make()).id];
  expect((await Promise.allSettled(ids.map(hold))).filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const id of ids) await run((db) => cancel(db, ctx, id));
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
it('deduplicates prompts, quarantines mismatches and refuses duplicate receipts', async () => {
  const { ctx, w } = await setup();
  const a = await prompt(ctx, 'TEST111111');
  await startTopup(ctx, a.input);
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  await expect(fulfillTopup(a.id, { ...a.cb, CheckoutRequestID: 'wrong' })).rejects.toThrow('Unmatched');
  await fulfillTopup(a.id, a.cb);
  const b = await prompt(ctx, 'TEST111111');
  expect((await fulfillTopup(b.id, b.cb)).success).toBe(false);
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
async function invoiceFixture() {
  const { organizationId } = await createTestOrganization();
  const [invoice] = await rawQuery<{ reference: string }>(
    "insert into enterprise_invoices(organization_id,due_at,plan_type,amount) values($1,now(),'starter',100) returning reference",
    [organizationId],
  );
  return invoice.reference;
}
const groupPayment = `insert into payments(group_id,amount,payment_method,status,mpesa_receipt_number,channel)
 values ($1,100,'mpesa','completed',$2,'paybill')`;
const enterprisePrompt = 'insert into enterprise_stk_attempts(reference,amount,checkout_id) values ($1,100,$2)';

it('allows one financial destination when three collectors race for a receipt', async () => {
  const { ctx, w } = await setup();
  const ref = await invoiceFixture();
  const receipt = 'RACE123456';
  const { id, cb } = await prompt(ctx, receipt);
  const outcomes = await Promise.allSettled([
    fulfillTopup(id, cb),
    run((db) => recordEnterpriseReceipt(db, ref, receipt, 100, 'paybill')),
    rawQuery(groupPayment, [ctx.groupId, receipt]),
  ]);
  for (const outcome of outcomes)
    if (outcome.status === 'rejected') expect(outcome.reason).toMatchObject({ code: 'KY231' });
  expect(outcomes[0].status).toBe('fulfilled');
  const [result] = await rawQuery(
    `select
    (select available from communications.wallets where id=$1) +
    (select received * 100 from enterprise_invoices where reference=$2) +
    (select coalesce(sum(amount),0) * 100 from payments where mpesa_receipt_number=$3) as cents,
    (select count(*) from communications.mpesa_claims where kind='receipt' and provider_key=$3) as claims`,
    [w.id, ref, receipt],
  );
  expect(result).toEqual({ cents: expect.stringMatching(/^10000(\.0+)?$/), claims: '1' });
});

it('preserves group receipt mirrors and quarantines a normalized wallet collision', async () => {
  const { ctx, w } = await setup();
  const receipt = 'GROUP12345';
  await rawQuery(groupPayment, [ctx.groupId, receipt]);
  await rawQuery(
    `insert into mpesa_transactions(group_id,transaction_type,direction,mpesa_receipt_number,amount,status)
    values($1,'c2b','inbound',$2,100,'completed')`,
    [ctx.groupId, receipt],
  );
  await expect(rawQuery(groupPayment, [ctx.groupId, receipt.toLowerCase()])).rejects.toMatchObject({ code: 'KY231' });
  const { id, cb } = await prompt(ctx, receipt);
  expect((await fulfillTopup(id, cb)).success).toBe(false);
  expect(await rawQuery('select state from communications.topups where id=$1', [id])).toEqual([
    { state: 'reconciliation_required' },
  ]);
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
});

it('holds a disputed receipt even if a later callback supplies a different one', async () => {
  const { ctx, w } = await setup();
  const ref = await invoiceFixture();
  const receipt = 'INVOICE123';
  await run((db) => recordEnterpriseReceipt(db, ref, receipt, 100, 'paybill'));
  const { id, cb } = await prompt(ctx, receipt);
  expect((await fulfillTopup(id, cb)).success).toBe(false);
  cb.CallbackMetadata.Item[2].Value = 'REPLACED12';
  expect((await fulfillTopup(id, cb)).success).toBe(false);
  const { reconcileTopup } = await import('@/lib/communications/topups');
  await expect(reconcileTopup(ctx.userId, { id })).rejects.toThrow('Escalate to finance');
  expect(
    await rawQuery('select kind,provider_key from communications.mpesa_conflicts where topup_id=$1', [id]),
  ).toEqual([{ kind: 'receipt', provider_key: receipt }]);
  await expect(rawQuery("update communications.topups set state='credited' where id=$1", [id])).rejects.toMatchObject({
    code: 'KY231',
  });
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
});

it('keeps a credited receipt and checkout bound and releases rolled-back claims', async () => {
  const { ctx, w } = await setup();
  const ref = await invoiceFixture();
  const receipt = 'BOUND12345';
  await expect(
    run(async (db) => {
      await db.query(groupPayment, [ctx.groupId, receipt]);
      throw new Error('rollback fixture');
    }),
  ).rejects.toThrow('rollback fixture');
  const { id, cb } = await prompt(ctx, receipt);
  expect((await fulfillTopup(id, cb)).success).toBe(true);
  await expect(rawQuery(enterprisePrompt, [ref, cb.CheckoutRequestID])).rejects.toMatchObject({ code: 'KY231' });
  await expect(run((db) => recordEnterpriseReceipt(db, ref, receipt, 100, 'paybill'))).rejects.toMatchObject({
    code: 'KY231',
  });
  await expect(rawQuery(groupPayment, [ctx.groupId, receipt])).rejects.toMatchObject({ code: 'KY231' });
  await expect(rawQuery('update communications.topups set receipt=null where id=$1', [id])).rejects.toMatchObject({
    code: 'KY231',
  });
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});

it('holds conflicting enterprise checkouts before a wallet can accept callbacks', async () => {
  const { ctx, w } = await setup();
  const ref = await invoiceFixture();
  const checkoutRequestId = randomUUID();
  await rawQuery(enterprisePrompt, [ref, checkoutRequestId]);
  jest.mocked(initiateStkPush).mockResolvedValueOnce({
    responseCode: '0',
    checkoutRequestId,
    merchantRequestId: randomUUID(),
    responseDescription: '',
    customerMessage: '',
  });
  const input = { phone: '0712345678', kes: 100, requestId: randomUUID() };
  const attempt = await startTopup(ctx, input);
  expect(attempt.state).toBe('reconciliation_required');
  expect(await rawQuery('select state,checkout_id from communications.topups where id=$1', [attempt.id])).toEqual([
    { state: 'reconciliation_required', checkout_id: null },
  ]);
  expect(await startTopup(ctx, input)).toMatchObject({ duplicate: true, state: 'reconciliation_required' });
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
});

it('does not bill an ambiguous status or expose unmatched inbound', async () => {
  const { ctx, w, p } = await setup();
  await fund(ctx);
  const q = await run((db) => quote(db, ctx, p));
  await run((db) => reserve(db, ctx, { quoteId: q.id }));
  await dispatchOne();
  const [m] = await rawQuery<{ id: string; recipient_id: string }>(
    'select wa_message_id id,to_phone recipient_id from whatsapp_messages',
  );
  await status({ ...m, status: 'read', timestamp: '1796745600' });
  await status({ ...m, status: 'delivered', timestamp: '1796745600' });
  expect(await balance(w.id)).toEqual({ available: '9900', reserved: '100' });
  await inbound({ id: 'inbound', from: m.recipient_id, type: 'text' }, 'test-phone');
  expect((await rawQuery('select group_id from communications.inbox'))[0].group_id).toBeNull();
  await status({
    ...m,
    status: 'delivered',
    pricing: { type: 'free_entry_point', category: 'utility' },
    timestamp: '1796745600',
  });
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
it('shows unlinked inbound metadata to platform reporting without contact details', async () => {
  await setup();
  await inbound({ id: 'wamid.unlinked', from: '254712345678', type: 'text', text: { body: 'private' } }, 'test-phone');
  const report = await run(analytics);
  expect(report.totals.inbound_unmatched).toBe('1');
  expect(report.unlinkedInbound).toEqual([{ kind: 'text', received_at: expect.any(Date) }]);
});
it('requires active organization access and never falls back to group funds', async () => {
  const { ctx, p, w } = await setup();
  await fund(ctx);
  const { organizationId, coordinatorId } = await createTestOrganization();
  process.env.COMMUNICATION_PILOT_IDS += ',' + organizationId;
  const org = { organizationId, groupId: '', userId: coordinatorId, role: 'organization_coordinator' };
  const create = () =>
    run((db) =>
      sponsor(db, org, {
        groupId: ctx.groupId,
        category: 'utility',
        monthly: 500,
        recipients: 5,
        ends: new Date(Date.now() + 86400000).toISOString(),
        roles: ['chairperson'],
        priority: 1,
      }),
    );
  await expect(create()).rejects.toThrow();
  await rawQuery(
    `insert into organization_group_access(organization_id,group_id,status,is_active,granted_by) values ($1,$2,'approved',true,$3)`,
    [organizationId, ctx.groupId, coordinatorId],
  );
  const s = await create();
  const q = await run((db) => quote(db, ctx, { ...p, sponsorId: s.id }));
  await expect(run((db) => reserve(db, ctx, { quoteId: q.id }))).rejects.toThrow('underfunded');
  await fund(org);
  const sponsored = await run((db) => quote(db, ctx, { ...p, sponsorId: s.id }));
  await run((db) => reserve(db, ctx, { quoteId: sponsored.id }));
  const reserves = new URLSearchParams('kind=reserve&from=2000-01-01');
  const orgPage = await run((db) => statementPage(db, org, reserves));
  const [owner] = await rawQuery(
    'select o.name,w.id from organizations o join communications.wallets w on w.organization_id=o.id where o.id=$1',
    [organizationId],
  );
  expect(orgPage).toMatchObject({ walletId: owner.id, ownerName: owner.name });
  expect(orgPage.items).toHaveLength(1);
  expect((await run((db) => statementPage(db, ctx, reserves))).items).toHaveLength(0);
  const orgReport = await run((db) => overview(db, org));
  expect(orgReport.wallet).toMatchObject({ available: '9900', reserved: '100' });
  expect(orgReport.sponsors[0].remaining).toBe('400');
  await rawQuery('update organization_group_access set is_active=false where organization_id=$1', [organizationId]);
  await dispatchOne();
  expect(sendApprovedTemplate).not.toHaveBeenCalled();
  expect(await balance(orgReport.wallet.id)).toEqual({ available: '10000', reserved: '0' });
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
import { analytics, manage } from '@/lib/communications/admin';
import { GET as groupGet, POST as groupPost } from '@/app/api/v1/communications/[action]/route';
import { GET as adminGet } from '@/app/api/admin/communications/[action]/route';
import { authHeaders, backofficeHeaders, buildRequest } from './helpers/request';

it('paginates identical names, searches beyond 1,000 and scopes directory access', async () => {
  const { ctx } = await setup();
  const other = await createTestGroup('chairperson');
  await rawQuery(`UPDATE members SET first_name='Zebra',last_name='Outside' WHERE id=$1`, [other.officerId]);
  await rawQuery(
    `WITH inserted AS (
   INSERT INTO members(first_name,last_name,phone,password_hash)
   SELECT CASE WHEN n=1001 THEN 'Zebra' ELSE 'Directory' END,'Member',
          '2541'||lpad(n::text,8,'0'),'fixture' FROM generate_series(1,1001) n
   RETURNING id,first_name,last_name,phone)
   SELECT link_member_to_group(id,$1,'member',first_name,last_name,phone) FROM inserted`,
    [ctx.groupId],
  );
  const page = (search: string, after?: { id: string; name: string } | null) =>
    run((db) => recipientPage(db, ctx, { search, after }));
  const first = await page('Directory');
  expect(first.items).toHaveLength(50);
  expect(first.next).toEqual(first.items.at(-1));
  const seen = new Set<string>();
  let current = first;
  for (let index = 0; index < 20; index++) {
    expect(current.items).toHaveLength(50);
    for (const member of current.items) seen.add(member.id);
    if (index < 19) {
      expect(current.next).not.toBeNull();
      current = await page('Directory', current.next);
    }
  }
  expect(current.next).toBeNull();
  expect(seen.size).toBe(1000);
  const result = await page('  zEBra ');
  expect(result.items).toEqual([{ id: expect.any(String), name: 'Zebra Member' }]);
  expect(result.next).toBeNull();
  expect((await page('%')).items).toEqual([]);
  const request = (userId: string, role: string) =>
    groupPost(
      buildRequest('/api/v1/communications/recipients', {
        method: 'POST',
        headers: authHeaders({ ...ctx, userId, role }),
        body: { search: 'Zebra' },
      }),
      { params: Promise.resolve({ action: 'recipients' }) },
    );
  expect((await request(ctx.userId, ctx.role)).status).toBe(200);
  expect((await request(result.items[0].id, 'member')).status).toBe(403);
  expect((await request(other.officerId, 'chairperson')).status).toBe(403);
  await rawQuery('update members set is_active=false where id=$1', [result.items[0].id]);
  expect((await page('zebra')).items).toEqual([]);
  expect(await run((db) => overview(db, ctx))).not.toHaveProperty('members');
});
it('enforces route scopes and independent approval with balanced compensation', async () => {
  const { ctx, w } = await setup();
  const other = await addGroupOfficer(ctx.groupId, ctx.userId, 'member');
  const request = (userId: string, role: string) =>
    groupGet(buildRequest('/api/v1/communications/wallet', { headers: authHeaders({ ...ctx, userId, role }) }), {
      params: Promise.resolve({ action: 'wallet' }),
    });
  expect((await request(other, 'member')).status).toBe(403);
  expect((await request(other, 'chairperson')).status).toBe(403);
  expect((await request(ctx.userId, ctx.role)).status).toBe(200);
  expect(
    (
      await adminGet(
        buildRequest('/api/admin/communications/overview', {
          headers: backofficeHeaders({ userId: other, platformRole: 'support' }),
        }),
        { params: Promise.resolve({ action: 'overview' }) },
      )
    ).status,
  ).toBe(403);
  await fund(ctx);
  const [credit] = await rawQuery("select id from communications.ledger where kind='credit'");
  const adjustment = await run((db) =>
    manage(db, ctx.userId, 'adjustments', { kind: 'refund', entryId: credit.id, reason: 'Confirmed test refund' }),
  );
  await expect(run((db) => manage(db, ctx.userId, 'approve', adjustment))).rejects.toThrow('different approver');
  await run((db) => manage(db, other, 'approve', adjustment));
  await expect(run((db) => manage(db, other, 'approve', adjustment))).rejects.toThrow();
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
  expect((await run(analytics)).totals).toMatchObject({ funding: '0', liability: '0', discrepancies: '0' });
});
it('does not send after a revoked opt-in or retry an ambiguous acceptance', async () => {
  const { ctx, w, p } = await setup();
  await fund(ctx);
  const hold = async () => {
    const q = await run((db) => quote(db, ctx, p));
    await run((db) => reserve(db, ctx, { quoteId: q.id }));
  };
  await hold();
  await run((db) => preferences(db, ctx, { category: 'utility', allowed: false }));
  await dispatchOne();
  expect(sendApprovedTemplate).not.toHaveBeenCalled();
  await run((db) => preferences(db, ctx, { category: 'utility', allowed: true }));
  await hold();
  jest.mocked(sendApprovedTemplate).mockResolvedValueOnce({ status: 'unknown' });
  await dispatchOne();
  await dispatchOne();
  expect(sendApprovedTemplate).toHaveBeenCalledTimes(1);
  expect(await balance(w.id)).toEqual({ available: '9900', reserved: '100' });
});
it('keeps unverified and malformed payment outcomes off the balance', async () => {
  const { ctx, w } = await setup();
  const a = await prompt(ctx);
  a.cb.CallbackMetadata.Item[0].Value = '101';
  await fulfillTopup(a.id, a.cb);
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
  expect((await run(analytics)).exceptions[0].kind).toBe('payment');
});
it('protects the balance from direct writes and separates approved promotional credit', async () => {
  const { ctx, w } = await setup();
  const checker = await addGroupOfficer(ctx.groupId, ctx.userId, 'treasurer');
  await expect(rawQuery('update communications.wallets set available=500 where id=$1', [w.id])).rejects.toThrow(
    'Only ledger',
  );
  const adjustment = await run((db) =>
    manage(db, ctx.userId, 'adjustments', {
      kind: 'promotion',
      walletId: w.id,
      cents: 500,
      reason: 'Approved fixture campaign',
    }),
  );
  await run((db) => manage(db, checker, 'approve', adjustment));
  expect((await rawQuery('select promotional,available from communications.wallets where id=$1', [w.id]))[0]).toEqual({
    available: '0',
    promotional: '500',
  });
});
it('repairs an interrupted credit from the stored callback and independently queried checkout', async () => {
  const { ctx, w } = await setup();
  const a = await prompt(ctx);
  const { reconcileTopup } = await import('@/lib/communications/topups');
  const { logMpesaCallback } = await import('@/lib/services/mpesa-callbacks.service');
  const raw = JSON.stringify({ communicationAttempt: a.id, Body: { stkCallback: a.cb } });
  expect(await logMpesaCallback('stk_push', '127.0.0.1', raw)).toBeTruthy();
  await rawQuery("update communications.topups set state='reconciliation_required' where id=$1", [a.id]);
  expect(await reconcileTopup(ctx.userId, { id: a.id })).toEqual({ credited: true });
  await fulfillTopup(a.id, a.cb);
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
it('accepts only the bound sender and releases a definite rejection', async () => {
  const { ctx, w, p } = await setup();
  await fund(ctx);
  const q = await run((db) => quote(db, ctx, p));
  await run((db) => reserve(db, ctx, { quoteId: q.id }));
  jest.mocked(sendApprovedTemplate).mockResolvedValueOnce({ status: 'rejected' });
  await dispatchOne();
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
  const q2 = await run((db) => quote(db, ctx, p));
  await run((db) => reserve(db, ctx, { quoteId: q2.id }));
  await dispatchOne();
  const [m] = await rawQuery<{ id: string; recipient_id: string }>(
    'select wa_message_id id,to_phone recipient_id from whatsapp_messages where wa_message_id is not null',
  );
  await recordStatus(
    { ...m, status: 'delivered', pricing: { type: 'regular', category: 'utility' }, timestamp: '1796745600' },
    'test-business',
    'wrong-sender',
  );
  expect(await balance(w.id)).toEqual({ available: '9900', reserved: '100' });
});
it('records cancellation without credit or automatic re-prompting', async () => {
  const { ctx, w } = await setup();
  const a = await prompt(ctx);
  jest.mocked(queryStkStatus).mockResolvedValueOnce({
    responseCode: '0',
    checkoutRequestId: a.cb.CheckoutRequestID,
    merchantRequestId: a.cb.MerchantRequestID,
    responseDescription: '',
    resultCode: '1032',
    resultDesc: '',
  });
  await fulfillTopup(a.id, { ...a.cb, ResultCode: 1032 });
  expect((await run((db) => overview(db, ctx))).payments[0].state).toBe('cancelled');
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
});
it('merges only approved member name fields and preserves fixed text across drafts and dispatch', async () => {
  const { ctx, p } = await setup(2, ['Greeting', 'Recipient', 'Event']);
  const input = { ...p, parameters: [{ field: 'first_name' }, { field: 'full_name' }, 'Meeting {{first_name}}'] };
  await expect(
    run((db) => quote(db, ctx, { ...input, parameters: [{ field: 'phone' }, 'abc', 'test'] })),
  ).rejects.toThrow();
  await run((db) => saveDraft(db, ctx, input));
  expect((await run((db) => overview(db, ctx))).draft.parameters).toEqual(input.parameters);
  await fund(ctx);
  const q = await run((db) => quote(db, ctx, input));
  expect(q.total).toBe('200');
  await run((db) => reserve(db, ctx, { quoteId: q.id }));
  await rawQuery("update members set first_name='Amina' where id=$1", [ctx.userId]);
  const profiles = await rawQuery<{ phone: string; first_name: string; last_name: string }>(
    'select phone,first_name,last_name from members where id=any($1::uuid[])',
    [p.memberIds],
  );
  await dispatchOne();
  await dispatchOne();
  expect(sendApprovedTemplate).toHaveBeenCalledTimes(2);
  for (const m of profiles) {
    expect(sendApprovedTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: m.phone.replace(/^\+/, ''),
        parameters: [m.first_name, m.first_name + ' ' + m.last_name, 'Meeting {{first_name}}'],
      }),
    );
  }
});
it('rejects invalid names at confirmation and releases a hold if the field becomes unusable before dispatch', async () => {
  const { ctx, w, p } = await setup(1, ['Name']);
  await fund(ctx);
  const q = await run((db) => quote(db, ctx, { ...p, parameters: [{ field: 'last_name' }] }));
  const rename = (value: string) => rawQuery('update members set last_name=$2 where id=$1', [ctx.userId, value]);
  await rename('Bad\nName');
  await expect(run((db) => reserve(db, ctx, { quoteId: q.id }))).rejects.toThrow('invalid name');
  await rename('Example');
  await run((db) => reserve(db, ctx, { quoteId: q.id }));
  await rename('Bad\nName');
  await dispatchOne();
  expect(sendApprovedTemplate).not.toHaveBeenCalled();
  expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
});
it('runs a draft through authenticated routes, signed delivery, replay and a scoped statement', async () => {
  const { ctx, w, p } = await setup();
  const { POST } = await import('@/app/api/v1/communications/[action]/route');
  const { POST: webhook } = await import('@/app/api/v1/webhooks/whatsapp/route');
  const post = async (action: string, body: unknown) => {
    const res = await POST(
      buildRequest('/api/v1/communications/' + action, { method: 'POST', headers: authHeaders(ctx), body }),
      { params: Promise.resolve({ action }) },
    );
    expect(res.status).toBe(200);
    return (await res.json()).data;
  };
  await post('draft', p);
  expect((await run((db) => overview(db, ctx))).draft.template_id).toBe(p.templateId);
  await fund(ctx);
  const q = await post('quote', p);
  await post('confirm', { quoteId: q.id });
  await dispatchOne();
  const [m] = await rawQuery<{ id: string; recipient_id: string }>(
    'select wa_message_id id,to_phone recipient_id from whatsapp_messages',
  );
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'test-business',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: 'test-phone' },
              statuses: [
                {
                  ...m,
                  status: 'delivered',
                  timestamp: '1796745600',
                  pricing: { type: 'regular', category: 'utility' },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const signature = createHmac('sha256', 'synthetic-only').update(JSON.stringify(payload)).digest('hex');
  const event = (sig: string) =>
    webhook(
      buildRequest('/api/v1/webhooks/whatsapp', {
        method: 'POST',
        body: payload,
        headers: { 'x-hub-signature-256': 'sha256=' + sig },
      }),
    );
  expect((await event('0'.repeat(64))).status).toBe(401);
  expect(await balance(w.id)).toEqual({ available: '9900', reserved: '100' });
  for (const response of await Promise.all([event(signature), event(signature)])) expect(response.status).toBe(200);
  expect(await balance(w.id)).toEqual({ available: '9900', reserved: '0' });
  const statement = await groupGet(
    buildRequest('/api/v1/communications/statement?kind=charge', { headers: authHeaders(ctx) }),
    { params: Promise.resolve({ action: 'statement' }) },
  );
  expect((await statement.json()).data.items).toMatchObject([{ kind: 'charge', amount: '100', category: 'utility' }]);
});
it('blocks payment prompts without a usable product or approved sender', async () => {
  const { ctx } = await setup();
  process.env.COMMUNICATION_APPROVED_SENDER_ID = 'other';
  await expect(prompt(ctx)).rejects.toThrow('disabled');
  process.env.COMMUNICATION_APPROVED_SENDER_ID = 'test-phone';
  await rawQuery('update communications.templates set archived_at=now()');
  await expect(prompt(ctx)).rejects.toThrow('disabled');
  expect(initiateStkPush).not.toHaveBeenCalled();
});
it('serializes actual fund contention without a budget and preserves historical prices', async () => {
  const { ctx, p, w } = await setup();
  await fund(ctx);
  const publish = (value: number) =>
    run((db) =>
      manage(db, ctx.userId, 'prices', {
        rules: { ...rules, value, maximumCents: 10000 },
        version: randomUUID(),
        category: 'utility',
        effectiveAt: new Date(Date.now() - (value === 7000 ? 60000 : 30000)).toISOString(),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        verified: true,
      }),
    );
  await publish(7000);
  const make = () => run((db) => quote(db, ctx, p));
  const one = await make(),
    two = await make();
  expect(one.unit).toBe('7000');
  await publish(9000);
  expect((await make()).unit).toBe('9000');
  const results = await Promise.allSettled([one, two].map((q) => run((db) => reserve(db, ctx, { quoteId: q.id }))));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(await balance(w.id)).toEqual({ available: '3000', reserved: '7000' });
});
it('rejects unsupported template IDs, tests schedule authorization and deduplicates recipients', async () => {
  const { ctx, p } = await setup();
  await expect(run((db) => quote(db, ctx, { ...p, templateId: randomUUID() }))).rejects.toThrow('template');
  await expect(
    run((db) => quote(db, ctx, { ...p, scheduledAt: new Date(Date.now() + 600000).toISOString() })),
  ).rejects.toThrow('disabled');
  const result = await run((db) => quote(db, ctx, { ...p, memberIds: [ctx.userId, ctx.userId, randomUUID()] }));
  expect(result).toMatchObject({ quantity: 1, reasons: { unavailable: 1, duplicate: 1 } });
});

async function disputeFixture() {
  const { ctx, w, p } = await setup(3);
  const [payer, maker, checker] = p.memberIds;
  const receipt = 'REVIEW0123';
  await rawQuery(groupPayment, [ctx.groupId, receipt]);
  const { id, cb, input } = await prompt(ctx, receipt);
  await fulfillTopup(id, cb);
  await rawQuery("update members set platform_role='super_admin' where id=any($1::uuid[])", [p.memberIds]);
  const { POST, GET } = await import('@/app/api/admin/communications/[action]/route');
  const headers = (actor: string) => ({ 'x-user-id': actor, 'x-aud': 'backoffice', 'x-platform-role': 'super_admin' });
  const post = (actor: string, action: string, body: Record<string, unknown>) =>
    POST(buildRequest('/api/admin/communications/' + action, { method: 'POST', headers: headers(actor), body }), {
      params: Promise.resolve({ action }),
    });
  const queue = (actor: string, view = 'open', role = 'super_admin') =>
    GET(
      buildRequest('/api/admin/communications/disputes?view=' + view, {
        method: 'GET',
        headers: { ...headers(actor), 'x-platform-role': role },
      }),
      { params: Promise.resolve({ action: 'disputes' }) },
    );
  const proposal = { topupId: id, outcome: 'duplicate', evidenceId: randomUUID(), verified: true };
  const decide = (actor: string, reviewId: string, decision = 'approve') =>
    post(actor, 'decide-dispute', { topupId: id, reviewId, decision, verified: true });
  return { payer, maker, checker, queue, post, proposal, decide, ctx, w, id, cb, input, receipt };
}

it('requires independent finance review and preserves claims, audit and balance through a concurrent approval', async () => {
  const { payer, maker, checker, queue, post, proposal, decide, ctx, w, id, cb, input, receipt } =
    await disputeFixture();
  const open = await (await queue(maker)).json();
  expect(open.data.items).toMatchObject([{ id, kind: 'receipt', cents: '10000', review_id: null }]);
  expect(JSON.stringify(open)).not.toContain(receipt);
  expect(JSON.stringify(open)).not.toContain('254712345678');
  expect((await post(payer, 'propose-dispute', proposal)).status).toBe(403);
  const attempts = await Promise.all([
    post(maker, 'propose-dispute', proposal),
    post(maker, 'propose-dispute', proposal),
  ]);
  expect(attempts.map((a) => a.status).sort()).toEqual([200, 409]);
  const reviewId = (await attempts.find((a) => a.status === 200)!.json()).data.id;
  expect((await decide(maker, reviewId)).status).toBe(409);
  expect((await decide(payer, reviewId)).status).toBe(403);
  const responses = await Promise.all([decide(checker, reviewId), decide(checker, reviewId)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await (await queue(maker)).json()).data.items).toHaveLength(0);
  expect((await (await queue(checker, 'closed')).json()).data.items).toMatchObject([
    { id, decision: 'approve', evidence_id: proposal.evidenceId },
  ]);
  expect(await rawQuery('select action,actor from communications.audit where target=$1 order by id', [id])).toEqual([
    { action: 'mpesa_dispute_propose', actor: maker },
    { action: 'mpesa_dispute_approve', actor: checker },
  ]);
  expect(await rawQuery('select group_id from communications.mpesa_claims where provider_key=$1', [receipt])).toEqual([
    { group_id: ctx.groupId },
  ]);
  expect(await rawQuery('select * from communications.ledger where topup_id=$1', [id])).toHaveLength(0);
  expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
  jest.mocked(queryStkStatus).mockClear();
  expect((await fulfillTopup(id, cb)).success).toBe(false);
  const differentAmount = structuredClone(cb);
  differentAmount.CallbackMetadata.Item[0].Value = '200.00';
  await expect(fulfillTopup(id, differentAmount)).rejects.toThrow('after closure');
  expect(queryStkStatus).not.toHaveBeenCalled();
  expect(await startTopup(ctx, input)).toMatchObject({ id, state: 'closed_uncredited', duplicate: true });
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  const fresh = await prompt(ctx);
  expect(fresh.id).not.toBe(id);
  expect((await fulfillTopup(fresh.id, fresh.cb)).success).toBe(true);
});

it('returns unsupported findings for correction and blocks stale or unauthorized decisions', async () => {
  const { maker, checker, post, proposal, decide, queue, id } = await disputeFixture();
  expect((await queue(maker, 'open', 'support')).status).toBe(403);
  expect((await post(maker, 'propose-dispute', { ...proposal, evidenceId: 'raw-receipt' })).status).toBe(422);
  expect((await post(maker, 'propose-dispute', { ...proposal, outcome: 'credit' })).status).toBe(422);
  expect((await post(maker, 'propose-dispute', { ...proposal, verified: false })).status).toBe(422);
  const review = (await (await post(maker, 'propose-dispute', proposal)).json()).data;
  expect((await decide(checker, review.id, 'more_evidence')).status).toBe(200);
  expect(await rawQuery('select state from communications.topups where id=$1', [id])).toEqual([
    { state: 'reconciliation_required' },
  ]);
  const replacement = (
    await (await post(maker, 'propose-dispute', { ...proposal, evidenceId: randomUUID(), outcome: 'no_debit' })).json()
  ).data;
  expect((await decide(checker, review.id)).status).toBe(409);
  await rawQuery('update members set is_active=false where id=$1', [checker]);
  expect((await decide(checker, replacement.id)).status).toBe(403);
  expect((await queue(checker)).status).toBe(403);
  expect((await (await queue(maker)).json()).data.items).toMatchObject([
    { id, own_review: true, review_id: replacement.id },
  ]);
});

it('enforces dispute history and terminal outcomes even on direct database writes', async () => {
  const { maker, checker, post, proposal, decide, id } = await disputeFixture();
  const change = (state: string) => rawQuery('update communications.topups set state=$2 where id=$1', [id, state]);
  await expect(change('closed_uncredited')).rejects.toThrow('approved uncredited');
  const review = (await (await post(maker, 'propose-dispute', proposal)).json()).data;
  await expect(
    rawQuery("update communications.mpesa_reviews set decision='approve',decided_by=requested_by where id=$1", [
      review.id,
    ]),
  ).rejects.toThrow();
  await expect(
    rawQuery("update communications.mpesa_reviews set outcome='external_refund' where id=$1", [review.id]),
  ).rejects.toThrow('history');
  expect((await decide(checker, review.id)).status).toBe(200);
  await expect(change('credited')).rejects.toThrow('closed dispute');
  await expect(rawQuery('delete from communications.mpesa_reviews where id=$1', [review.id])).rejects.toThrow(
    'Immutable',
  );
  await expect(
    rawQuery("update communications.mpesa_reviews set decision='more_evidence' where id=$1", [review.id]),
  ).rejects.toThrow('history');
});

it.each([false, true])(
  'requires provider confirmation on a missing checkout and preserves late successes (success before approval %s)',
  async (successBefore) => {
    const { ctx, w, p } = await setup(3);
    const [, maker, checker] = p.memberIds;
    await rawQuery("update members set platform_role='super_admin' where id=any($1::uuid[])", [[maker, checker]]);
    jest.mocked(initiateStkPush).mockRejectedValueOnce(new Error('uncertain response'));
    const { id, cb } = await prompt(ctx);
    const { reviewDispute, disputes } = await import('@/lib/communications/disputes');
    const { logMpesaCallback } = await import('@/lib/services/mpesa-callbacks.service');
    expect((await run((db) => disputes(db, maker, {}))).items).toMatchObject([{ id, kind: 'unbound' }]);
    const submit = (outcome: string) =>
      run((db) =>
        reviewDispute(db, maker, 'propose-dispute', { topupId: id, evidenceId: randomUUID(), outcome, verified: true }),
      );
    await expect(submit('duplicate')).rejects.toThrow('Verify no debit');
    const proposal = await submit('no_debit');
    const approve = () =>
      run((db) =>
        reviewDispute(db, checker, 'decide-dispute', {
          topupId: id,
          reviewId: proposal.id,
          decision: 'approve',
          verified: true,
        }),
      );
    if (!successBefore) await approve();
    expect(
      await logMpesaCallback(
        'stk_push',
        '127.0.0.1',
        JSON.stringify({ communicationAttempt: id, Body: { stkCallback: cb } }),
      ),
    ).toBeTruthy();
    if (successBefore) await expect(approve()).rejects.toThrow('successful callback');
    await expect(fulfillTopup(id, cb)).rejects.toThrow(successBefore ? 'Unmatched' : 'after closure');
    expect(await rawQuery('select state from communications.topups where id=$1', [id])).toEqual([
      { state: successBefore ? 'reconciliation_required' : 'closed_uncredited' },
    ]);
    expect(await balance(w.id)).toEqual({ available: '0', reserved: '0' });
  },
);

it('limits a pilot wallet to one authorized prompt and one utility reservation across competing quotes', async () => {
  const { ctx, p, w } = await setup();
  const original = process.env;
  process.env = {
    ...original,
    COMMUNICATION_SINGLE_USE_TEST: 'true',
    COMMUNICATION_PILOT_PAYER_ID: ctx.userId,
    COMMUNICATION_PILOT_RECIPIENT_ID: ctx.userId,
    COMMUNICATION_PILOT_TEMPLATE_ID: p.templateId,
  };
  try {
    await rawQuery("update members set phone='254712345678' where id=$1", [ctx.userId]);
    await rawQuery(
      "insert into communications.consents(group_id,member_id,phone,category,allowed,source) values ($1,$2,'254712345678','utility',true,'fixture')",
      [ctx.groupId, ctx.userId],
    );
    await expect(startTopup(ctx, { requestId: randomUUID(), phone: '0712345679', kes: 100 })).rejects.toThrow();
    await expect(startTopup(ctx, { requestId: randomUUID(), phone: '0712345678', kes: 101 })).rejects.toThrow();
    await fund(ctx);
    await expect(prompt(ctx)).rejects.toThrow('already been requested');
    expect(initiateStkPush).toHaveBeenCalledTimes(1);
    const quotes = await Promise.all([1, 2].map(() => run((db) => quote(db, ctx, p))));
    process.env.COMMUNICATION_PILOT_RECIPIENT_ID = randomUUID();
    await expect(run((db) => reserve(db, ctx, { quoteId: quotes[0].id }))).rejects.toThrow();
    process.env.COMMUNICATION_PILOT_RECIPIENT_ID = ctx.userId;
    const results = await Promise.allSettled(quotes.map((q) => run((db) => reserve(db, ctx, { quoteId: q.id }))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balance(w.id)).toEqual({ available: '9900', reserved: '100' });
  } finally {
    process.env = original;
  }
});

describe('group rollout', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = { ...original, COMMUNICATION_GROUP_ROLLOUT: 'setup', WHATSAPP_INBOUND_ENABLED: 'true' };
  });
  afterEach(() => {
    process.env = original;
  });

  it('opens setup for non-pilot groups and blocks funding and reservations until launch', async () => {
    const { ctx, p } = await setup(2);
    delete process.env.COMMUNICATION_PILOT_IDS;
    const summary = () => run((db) => overview(db, ctx));
    expect((await summary()).readiness).toMatchObject({ eligible: true, matched: 2, deliveryEnabled: false });
    await expect(prompt(ctx)).rejects.toThrow('disabled');
    const q = await run((db) => quote(db, ctx, p));
    await expect(run((db) => reserve(db, ctx, { quoteId: q.id }))).rejects.toThrow('disabled');
    expect(initiateStkPush).not.toHaveBeenCalled();
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'all';
    expect((await summary()).flags.topups).toBe(true);
    await fund(ctx);
    await fund(ctx);
    await run((db) => reserve(db, ctx, { quoteId: q.id }));
    await dispatchOne();
    expect(sendApprovedTemplate).toHaveBeenCalledTimes(1);
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'setup';
    await dispatchOne();
    expect(sendApprovedTemplate).toHaveBeenCalledTimes(1);
  });

  it('registers approved versions across eligible groups and rejects partial or invalid batches', async () => {
    const { ctx } = await setup();
    const second = await createTestGroup('chairperson');
    const groups = [ctx.groupId, second.groupId];
    const template = {
      providerId: '1234',
      name: 'meeting',
      language: 'en',
      version: 1,
      category: 'utility',
      purpose: 'Meeting reminder',
      variables: [],
      body: 'Meeting today',
      verified: true,
    };
    const register = (groupIds: string[], category = 'utility') =>
      run((db) => manage(db, ctx.userId, 'templates', { ...template, category, groupIds }));
    await expect(register([...groups, randomUUID()])).rejects.toThrow('eligible groups');
    await expect(register(groups, 'authentication')).rejects.toThrow();
    await expect(register(groups)).resolves.toMatchObject({ count: 2 });
    const third = await createTestGroup('chairperson');
    await expect(register([third.groupId, ctx.groupId])).rejects.toThrow();
    const report = await run(analytics);
    expect(report.templates.filter((t) => t.name === 'meeting')).toHaveLength(2);
    expect(report.groups.find((g) => g.id === third.groupId)?.templates).toBe(0);
    expect((await run((db) => overview(db, ctx))).readiness?.id).toBe(ctx.groupId);
    expect(await rawQuery("select id from communications.audit where action='templates'")).toHaveLength(2);
  });

  it('releases queued reservations if the group disables outreach', async () => {
    const { ctx, p, w } = await setup();
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'all';
    await fund(ctx);
    const q = await run((db) => quote(db, ctx, p));
    await run((db) => reserve(db, ctx, { quoteId: q.id }));
    await rawQuery("update groups set workspace_modules=ARRAY['welfare'] where id=$1", [ctx.groupId]);
    await dispatchOne();
    expect(sendApprovedTemplate).not.toHaveBeenCalled();
    expect(await balance(w.id)).toEqual({ available: '10000', reserved: '0' });
    expect((await run(analytics)).groups.find((g) => g.id === ctx.groupId)?.eligible).toBe(false);
  });

  it('requires a current matching opt-in before allowing a group to request payment', async () => {
    const { ctx } = await setup();
    process.env.COMMUNICATION_GROUP_ROLLOUT = 'all';
    await run((db) => preferences(db, ctx, { category: 'utility', allowed: false }));
    await run((db) => preferences(db, ctx, { category: 'marketing', allowed: true }));
    const summary = await run((db) => overview(db, ctx));
    expect(summary.readiness).toMatchObject({ matched: 0, optedIn: 1 });
    expect(summary.flags.topups).toBe(false);
    await expect(prompt(ctx)).rejects.toThrow('disabled');
    expect(initiateStkPush).not.toHaveBeenCalled();
  });
});
