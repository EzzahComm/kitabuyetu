import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { backofficeHeaders, buildRequest } from './helpers/request';
import { withOrganizationAccess } from '@/lib/auth/middleware';
import { assignOrganizationPlan } from '@/lib/services/organization-plan.service';
import {
  assertEnterpriseCoverage,
  getEnterpriseBilling,
  promptEnterprisePayment,
  sendEnterpriseInvoice,
} from '@/lib/services/enterprise-billing.service';
import {
  auditEnterpriseInvoices,
  enterpriseExceptions,
  checkEnterprisePrompt,
} from '@/lib/services/enterprise-reconciliation';
import { handleC2BConfirmation } from '@/lib/services/mpesa-c2b.service';
import { handleSTKCallback } from '@/lib/services/mpesa-stk.service';
import { sendEmailWithFallback } from '@/lib/email/provider';
import { queryStkStatus } from '@/lib/services/daraja.service';
jest.mock('@/lib/email/provider', () => ({ sendEmailWithFallback: jest.fn().mockResolvedValue({ success: true }) }));
jest.mock('@/components/pdf/billing-document', () => ({
  ...jest.requireActual('@/components/pdf/billing-document'),
  billingAttachment: jest.fn(async () => ({ filename: 'test.pdf', content: Buffer.from('test') })),
}));
jest.mock('@/lib/services/daraja.service', () => ({
  ...jest.requireActual('@/lib/services/daraja.service'),
  initiateStkPush: jest.fn(async () => ({
    responseCode: '0',
    checkoutRequestId: 'checkout',
    merchantRequestId: 'merchant',
  })),
  queryStkStatus: jest.fn(async () => ({
    responseCode: '0',
    checkoutRequestId: 'checkout',
    merchantRequestId: 'merchant',
    resultCode: '0',
  })),
}));

const original = process.env;
beforeEach(async () => {
  process.env = { ...original, ENTERPRISE_BILLING_LIFECYCLE_ENABLED: 'true' };
  await resetDatabase();
});
afterEach(() => {
  process.env = original;
});
afterAll(resetDatabase);

async function setup(days: number) {
  const { organizationId: id, coordinatorId: user } = await createTestOrganization();
  await assignOrganizationPlan(id, 'starter', user);
  await rawQuery("update organizations set email='test@example.org' where id=$1", [id]);
  await rawQuery(
    `update enterprise_coverage set trial_policy='pilot',trial_days=60,grace_days=5,invoice_lead_days=5,
 trial_started_at=now()+($2::int-60)*interval '1 day',trial_ends_at=now()+$2::int*interval '1 day' where organization_id=$1`,
    [id, days],
  );
  return { id, user };
}
function pay(reference: string, receipt = 'KYTEST0001', amount = '2999') {
  return handleC2BConfirmation(
    {
      TransactionType: 'Pay Bill',
      TransID: receipt,
      TransTime: '',
      TransAmount: amount,
      BusinessShortCode: process.env.MPESA_SHORTCODE!,
      BillRefNumber: reference,
      MSISDN: '',
    },
    '',
    { skipIpCheck: true },
  );
}

it('issues one Day 55 invoice and preserves remaining coverage across concurrent early payments', async () => {
  const { id } = await setup(6);
  expect((await getEnterpriseBilling(id)).reference).toBeNull();
  await rawQuery("UPDATE enterprise_coverage SET trial_ends_at=now()+interval '5 days' WHERE organization_id=$1", [id]);
  await Promise.all([sendEnterpriseInvoice(), sendEnterpriseInvoice()]);
  expect(sendEmailWithFallback).toHaveBeenCalledTimes(1);
  const { reference, state } = await getEnterpriseBilling(id);
  expect(state).toBe('trial');
  expect(reference).toBeTruthy();
  await Promise.all([pay(reference), pay(reference)]);
  expect(
    await rawQuery("SELECT paid_until=trial_ends_at+interval '1 month' AS preserved FROM enterprise_coverage"),
  ).toEqual([{ preserved: true }]);
  expect(await enterpriseExceptions(id)).toHaveLength(0);
  await rawQuery(
    "UPDATE enterprise_coverage SET paid_until=now()+interval '4 days',trial_ends_at=now()-interval '1 day' WHERE organization_id=$1",
    [id],
  );
  const renewal = await getEnterpriseBilling(id);
  expect(renewal.state).toBe('paid');
  expect(renewal.reference).not.toBe(reference);
  expect(renewal.reference).toBeTruthy();
});

it('keeps grace access for five days, permits scoped reads and restores writes only on full settlement', async () => {
  const { id, user } = await setup(-4);
  expect((await getEnterpriseBilling(id)).state).toBe('grace_period');
  await assertEnterpriseCoverage(id);
  await rawQuery("UPDATE enterprise_coverage SET trial_ends_at=now()-interval '5 days' WHERE organization_id=$1", [id]);
  const { reference, state } = await getEnterpriseBilling(id);
  expect(state).toBe('read_only');
  const headers = backofficeHeaders({ userId: user, platformRole: 'organization_coordinator', organizationId: id });
  const check = (method: string) =>
    withOrganizationAccess(
      buildRequest('/api/admin/organization/groups', { headers, method }),
      'organization.groups.view',
      async () => new Response('ok'),
    );
  expect((await check('GET')).status).toBe(200);
  expect((await check('POST')).status).toBe(402);
  await pay(reference, 'PARTIAL1', '2000');
  expect((await check('POST')).status).toBe(402);
  await pay(reference, 'PARTIAL2', '999');
  expect((await check('POST')).status).toBe(200);
  expect((await getEnterpriseBilling(id)).state).toBe('paid');
});

it('holds a successful provider query for receipt verification and handles late callbacks exactly once', async () => {
  const { id, user } = await setup(3);
  await expect(promptEnterprisePayment(id, '254711111111', id)).rejects.toMatchObject({ statusCode: 403 });
  await promptEnterprisePayment(id, '254711111111', user);
  await expect(promptEnterprisePayment(id, '254711111111', user)).rejects.toThrow(/Refresh/);
  const [attempt] = await rawQuery<{ id: string }>(
    "UPDATE enterprise_stk_attempts SET initiated_at=now()-interval '10 minutes' RETURNING id",
  );
  await checkEnterprisePrompt();
  expect(queryStkStatus).toHaveBeenCalledWith('checkout');
  expect(await getEnterpriseBilling(id, user)).toMatchObject({ can_prompt: true, prompt_pending: true });
  await rawQuery("UPDATE enterprise_invoices SET last_prompt_at=now()-interval '30 minutes' WHERE organization_id=$1", [
    id,
  ]);
  await expect(promptEnterprisePayment(id, '254711111111', user)).rejects.toThrow(/Refresh/);
  expect(await auditEnterpriseInvoices()).toMatchObject({ exceptions: 1 });
  expect((await getEnterpriseBilling(id)).state).toBe('trial');
  expect(await enterpriseExceptions(id)).toHaveLength(1);
  const callback = (receipt: string) =>
    handleSTKCallback(
      {
        enterpriseAttempt: attempt.id,
        Body: {
          stkCallback: {
            MerchantRequestID: 'merchant',
            CheckoutRequestID: 'checkout',
            ResultCode: 0,
            ResultDesc: 'ok',
            CallbackMetadata: {
              Item: [
                { Name: 'Amount', Value: 2999 },
                { Name: 'MpesaReceiptNumber', Value: receipt },
              ],
            },
          },
        },
      },
      '',
      { skipIpCheck: true },
    );
  await callback('STKTEST01');
  await callback('STKTEST01');
  await expect(callback('STKOTHER')).rejects.toThrow(/reconciliation/);
  expect((await getEnterpriseBilling(id)).state).toBe('paid');
  expect(await enterpriseExceptions(id)).toHaveLength(0);
});

it('holds changed plan payments and rejects conflicting receipt reuse', async () => {
  const { id, user } = await setup(2);
  const { reference } = await getEnterpriseBilling(id);
  await assignOrganizationPlan(id, 'growth', user);
  expect((await getEnterpriseBilling(id)).needs_review).toBe(true);
  await pay(reference);
  await expect(pay(reference, 'KYTEST0001', '1')).rejects.toThrow(/Conflicting/);
  expect((await getEnterpriseBilling(id)).state).toBe('trial');
  expect(await enterpriseExceptions(id)).toHaveLength(1);
});

it('preserves legacy policy while disabled and flags excess receipts without extending twice', async () => {
  const { id } = await setup(4);
  process.env.ENTERPRISE_BILLING_LIFECYCLE_ENABLED = 'false';
  expect((await getEnterpriseBilling(id)).reference).toBeNull();
  process.env.ENTERPRISE_BILLING_LIFECYCLE_ENABLED = 'true';
  const { reference } = await getEnterpriseBilling(id);
  await pay(reference);
  const paid = (await getEnterpriseBilling(id)).paid_until;
  await pay(reference, 'EXTRA003', '1');
  expect((await getEnterpriseBilling(id)).paid_until).toEqual(paid);
  expect(await enterpriseExceptions(id)).toEqual([{ reference, issue: 'Overpayment' }]);
});

it('does not grant a new period for a failed STK callback', async () => {
  const { id, user } = await setup(1);
  await promptEnterprisePayment(id, '254711111111', user);
  const [attempt] = await rawQuery<{ id: string }>('select id from enterprise_stk_attempts');
  await handleSTKCallback(
    {
      enterpriseAttempt: attempt.id,
      Body: {
        stkCallback: {
          CheckoutRequestID: 'checkout',
          MerchantRequestID: 'merchant',
          ResultCode: 1032,
          ResultDesc: 'cancelled',
        },
      },
    },
    '',
    { skipIpCheck: true },
  );
  expect(await getEnterpriseBilling(id, user)).toMatchObject({
    state: 'trial',
    prompt_pending: false,
    paid_until: null,
  });
  expect(await rawQuery('select receipt from enterprise_mpesa_receipts')).toHaveLength(0);
});
