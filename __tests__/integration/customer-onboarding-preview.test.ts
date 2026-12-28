/**
 * End-to-end synthetic business scenario with real migrated Postgres.
 * Acceptance and payment confirmations are fixture inputs: never ingest real
 * customer records, initiate an STK prompt, or dispatch any generated job.
 * The preview itself never calls any of these services or mutates state.
 */
import { randomUUID } from 'node:crypto';
import { withAdminDb, withDb } from '@/lib/db';
import { previewSyntheticOnboarding } from '@/lib/billing/onboarding-preview';
import { billingService } from '@/lib/services/billing.service';
import { assertEntitlement } from '@/lib/auth/subscription-gate';
import { assertEnterpriseCoverage } from '@/lib/services/enterprise-billing.service';
import { assignOrganizationPlan, getOrganizationPlan } from '@/lib/services/organization-plan.service';
import { getCustomerHealth } from '@/lib/services/customer-health';
import { PLAN_MONTHLY_FEES, ORGANIZATION_PLAN_MONTHLY_FEES, type SubscriptionProduct } from '@/types/enums';
import { createTestGroup, createTestOrganization } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';
import { notifyMember } from '@/lib/services/notifications.service';

jest.mock('@/lib/services/notifications.service', () => ({
  ...jest.requireActual('@/lib/services/notifications.service'),
  notifyMember: jest.fn().mockResolvedValue(undefined),
}));

const catalogs = ['kitabu_yetu', 'chama_reminder', 'changisha'] as const;
const scope = (kind: 'group' | 'organization', id: string) => ({ kind, id });
const now = '2026-12-28';

async function fixturePayment(
  groupId: string,
  product: SubscriptionProduct,
  amount = PLAN_MONTHLY_FEES[product].starter,
) {
  const checkout = randomUUID();
  await rawQuery(
    `INSERT INTO mpesa_stk_requests
       (group_id, checkout_request_id, merchant_request_id, phone, amount, account_reference,
        description, purpose, status, plan_type, product)
     VALUES ($1,$2,$2,'254700000000',$3,'FIXTURE','plan','subscription','completed','starter',$4)`,
    [groupId, checkout, amount, product],
  );
  const [payment] = await rawQuery<{ id: string }>(
    `INSERT INTO payments (group_id, amount, payment_method, status, mpesa_checkout_request_id, payment_date)
     VALUES ($1,$2,'mpesa','completed',$3,now()) RETURNING id`,
    [groupId, amount, checkout],
  );
  return { paymentId: payment.id, amountPaid: amount };
}

async function snapshot() {
  return (
    await rawQuery(`SELECT
    (SELECT count(*) FROM groups) AS groups,
    (SELECT count(*) FROM members) AS members,
    (SELECT count(*) FROM subscriptions) AS subscriptions,
    (SELECT count(*) FROM organization_subscriptions) AS org_subscriptions,
    (SELECT count(*) FROM enterprise_coverage) AS coverage,
    (SELECT count(*) FROM organization_group_access) AS grants,
    (SELECT count(*) FROM payments) AS payments,
    (SELECT count(*) FROM invoices) AS invoices,
    (SELECT count(*) FROM billing_quotations) AS quotations,
    (SELECT count(*) FROM enterprise_invoices) AS enterprise_invoices,
    (SELECT count(*) FROM job_queue) AS jobs`)
  )[0];
}

it('replays one existing group across three products and separate Enterprise coverage without new identities or preview writes', async () => {
  const network = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected network call in onboarding fixture'));
  await resetDatabase();
  try {
    const { groupId, officerId } = await createTestGroup('chairperson');
    const { groupId: otherGroupId, officerId: otherOfficer } = await createTestGroup('chairperson');
    const { organizationId, coordinatorId } = await createTestOrganization();
    await assignOrganizationPlan(organizationId, 'starter', coordinatorId);
    const ctx = { groupId, userId: officerId, role: 'chairperson' as const };
    const otherCtx = { groupId: otherGroupId, userId: otherOfficer, role: 'chairperson' as const };
    const group = scope('group', groupId),
      org = scope('organization', organizationId);
    const quoteId = randomUUID(),
      leadRef = randomUUID(),
      enterpriseQuoteId = randomUUID();
    const baseQuote = {
      client: 'Synthetic client',
      email: 'fixture@example.invalid',
      validUntil: '2027-01-02',
      terms: 'Fixture only',
    };
    const groupQuote = {
      ...baseQuote,
      id: quoteId,
      account: group,
      items: catalogs.map((product) => ({
        description: product,
        plan: 'Starter',
        quantity: 1,
        unitPrice: String(PLAN_MONTHLY_FEES[product].starter),
      })),
    };
    // The quoted row is the existing durable issued document. Insert fixture
    // directly to avoid enqueuing email from the issuance service.
    await rawQuery('INSERT INTO billing_quotations(id,details,created_by,group_id) VALUES ($1,$2,$3,$4)', [
      quoteId,
      groupQuote,
      officerId,
      groupId,
    ]);
    const [storedGroupQuote] = await rawQuery('SELECT details FROM billing_quotations WHERE id=$1 AND group_id=$2', [
      quoteId,
      groupId,
    ]);
    const acceptance = {
      leadRef,
      quoteId,
      acceptedOn: now,
      scope: group,
      payer: group,
      selections: catalogs.map((product, line) => ({
        kind: 'group',
        product,
        plan: 'starter',
        cycle: 'monthly',
        line,
      })),
    };
    const groupPreview = async () => {
      const subs = await Promise.all(catalogs.map((product) => billingService.getSubscription(ctx, product)));
      return previewSyntheticOnboarding({
        mode: 'synthetic_fixture',
        asOf: now,
        quote: storedGroupQuote.details,
        acceptance,
        observed: {
          ...group,
          authorized: true,
          active: subs.flatMap((s, i) => (s ? [{ product: catalogs[i], plan: s.plan_type }] : [])),
        },
      });
    };
    const before = await snapshot();
    const first = await groupPreview();
    expect(first).toMatchObject({
      items: [
        { product: 'chama_reminder', outcome: 'awaiting_verified_payment' },
        { product: 'changisha', outcome: 'awaiting_verified_payment' },
        { product: 'kitabu_yetu', outcome: 'existing_access' },
      ],
    });
    expect(await groupPreview()).toEqual(first);
    expect(await snapshot()).toEqual(before);
    await expect(assertEntitlement({ ...ctx, permissions: ['billing.manage'] }, 'chama_reminder')).rejects.toThrow();
    expect(await billingService.getSubscription(otherCtx, 'kitabu_yetu')).not.toBeNull();

    // The preview is not the activator. Simulate confirmed receipts in the
    // fixture and exercise the real existing domain service independently.
    const reminder = await fixturePayment(groupId, 'chama_reminder');
    const changisha = await fixturePayment(groupId, 'changisha');
    const underpaid = await fixturePayment(groupId, 'chama_reminder', PLAN_MONTHLY_FEES.chama_reminder.starter - 1);
    const activate = (product: SubscriptionProduct, receipt: typeof reminder, scopeId = groupId) =>
      withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId: scopeId,
          product,
          planType: 'starter',
          ...receipt,
        }),
      );

    await expect(activate('chama_reminder', underpaid)).rejects.toThrow(/does not cover/);
    await expect(activate('changisha', reminder)).rejects.toThrow(/does not match/);
    await expect(activate('chama_reminder', reminder, otherGroupId)).rejects.toThrow(/completed M-Pesa/);
    const concurrent = await Promise.all([activate('chama_reminder', reminder), activate('chama_reminder', reminder)]);
    expect(concurrent.filter(Boolean)).toHaveLength(1);
    expect(await activate('chama_reminder', reminder)).toBeNull();
    expect(await activate('changisha', changisha)).not.toBeNull();
    expect(await activate('changisha', changisha)).toBeNull();
    for (const product of catalogs)
      await expect(assertEntitlement({ ...ctx, permissions: ['billing.manage'] }, product)).resolves.toBeUndefined();

    const settled = await snapshot();
    expect(settled.groups).toBe(before.groups);
    expect(settled.members).toBe(before.members);
    expect(Number(settled.subscriptions) - Number(before.subscriptions)).toBe(2);
    expect(settled.invoices).toBe(before.invoices);
    expect(settled.quotations).toBe(before.quotations);
    expect(settled.grants).toBe(before.grants);
    const final = await groupPreview();
    expect(final).toMatchObject({
      items: catalogs
        .map((product) => ({ product, outcome: 'existing_access' }))
        .sort((a, b) => a.product.localeCompare(b.product)),
    });
    expect(await groupPreview()).toEqual(final);

    const orgPlan = (await getOrganizationPlan(organizationId)).subscription;
    const coverage = await assertEnterpriseCoverage(organizationId, true);
    const enterprise = {
      mode: 'synthetic_fixture',
      asOf: now,
      quote: {
        ...baseQuote,
        id: enterpriseQuoteId,
        account: org,
        items: [
          {
            description: 'Enterprise',
            plan: 'Starter',
            quantity: 1,
            unitPrice: String(ORGANIZATION_PLAN_MONTHLY_FEES.starter),
          },
        ],
      },
      acceptance: {
        leadRef,
        quoteId: enterpriseQuoteId,
        acceptedOn: now,
        scope: org,
        payer: org,
        selections: [{ kind: 'organization', plan: 'starter', line: 0 }],
      },
      observed: { ...org, authorized: true, plan: orgPlan?.plan_type, coverage },
    };
    expect(previewSyntheticOnboarding(enterprise)).toMatchObject({
      items: [{ product: 'enterprise', outcome: 'existing_access' }],
    });
    expect(
      previewSyntheticOnboarding({ ...enterprise, acceptance: { ...enterprise.acceptance, payer: group } }),
    ).toMatchObject({ status: 'blocked', reason: 'payer_requires_review' });
    expect(
      previewSyntheticOnboarding({ ...enterprise, observed: { ...enterprise.observed, id: otherGroupId } }),
    ).toMatchObject({ status: 'blocked', reason: 'scope_requires_review' });
    const health = await getCustomerHealth(organizationId);
    expect(health?.steps.length).toBeGreaterThanOrEqual(2);
    expect(health?.steps.find((s) => s.label.includes('Link your first group'))?.done).toBe(false);
    expect(await billingService.getSubscription(otherCtx, 'chama_reminder')).toBeNull();
    expect(await snapshot()).toEqual(settled);
    expect(notifyMember).toHaveBeenCalledTimes(2); // mocked, zero provider sends
    expect(network).not.toHaveBeenCalled();

    // With TENANT_DATABASE_URL configured, enforce actual scoped access,
    // even for a raw SELECT without the service's own group filter.
    if (process.env.TENANT_DATABASE_URL) {
      const rows = await withDb(ctx, async (db) => (await db.query('SELECT group_id FROM subscriptions')).rows);
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.group_id === groupId)).toBe(true);
      const role = await withDb(ctx, async (db) => (await db.query('SELECT current_user AS role')).rows[0].role);
      expect(role).toBe('app_tenant');
    }
  } finally {
    network.mockRestore();
    await resetDatabase();
  }
});
