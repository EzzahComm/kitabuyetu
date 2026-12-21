/**
 * Payment-gated subscription activation (migration 138) against real Postgres.
 *
 * Before this, `upgradePlan()` set status='active' on any plan with no payment
 * check at all — `billing.manage` was the only gate, so a chairperson could
 * POST /api/v1/billing/plans and land on the top tier with zero money moving.
 * The billing page ran an STK push first, but that sequencing lived entirely
 * in the client and the server never verified it.
 *
 * Integration rather than unit tests: the exactly-once guarantee is a
 * UNIQUE(payment_id) constraint plus a FOR UPDATE lock and a
 * one-active-per-product partial index, none of which a mocked pg client
 * would enforce — it would accept every assertion here while proving nothing.
 */
import { rawQuery } from './helpers/db';
import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { withAdminDb } from '@/lib/db';
import { billingService } from '@/lib/services/billing.service';
import { PLAN_MONTHLY_FEES } from '@/types/enums';
import type { PlanType, SubscriptionProduct } from '@/types/enums';

/** A completed M-Pesa payment plus the STK request that says what it bought. */
async function payFor(
  groupId: string,
  planType: PlanType,
  product: SubscriptionProduct,
  amount: number,
): Promise<string> {
  const suffix = Math.random().toString(36).slice(2, 14);
  const checkoutId = `ws_CO_${suffix}`;
  await rawQuery(
    `INSERT INTO mpesa_stk_requests
       (group_id, checkout_request_id, merchant_request_id, phone, amount,
        account_reference, description, purpose, status, plan_type, product)
     VALUES ($1,$2,$3,'254700000000',$4,'SUBSCRIPT','plan','subscription','completed',$5,$6)`,
    [groupId, checkoutId, `mr_${suffix}`, amount.toFixed(2), planType, product],
  );
  const [row] = await rawQuery<{ id: string }>(
    `INSERT INTO payments
       (group_id, amount, payment_method, status, mpesa_checkout_request_id, payment_date)
     VALUES ($1,$2,'mpesa','completed',$3,NOW())
     RETURNING id`,
    [groupId, amount.toFixed(2), checkoutId],
  );
  return row.id;
}

async function activeSub(groupId: string, product: SubscriptionProduct) {
  const rows = await rawQuery<{ plan_type: string; status: string; payment_id: string | null }>(
    `SELECT plan_type, status, payment_id FROM subscriptions
     WHERE group_id = $1 AND product = $2 AND status = 'active'`,
    [groupId, product],
  );
  return rows[0] ?? null;
}

describe('payment-gated subscription activation', () => {
  let groupId: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ groupId } = await createTestGroup('chairperson'));
  });

  it('keeps the recorded cycle and paid anniversary across early renewals', async () => {
    const monthly = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    async function purchase(months: number) {
      const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', monthly * months);
      await rawQuery(
        `UPDATE mpesa_stk_requests SET billing_cycle=$2
        WHERE checkout_request_id=(SELECT mpesa_checkout_request_id FROM payments WHERE id=$1)`,
        [paymentId, months === 6 ? 'biannual' : 'monthly'],
      );
      return withAdminDb(async (db) => {
        const plan = { groupId, planType: 'growth', product: 'kitabu_yetu' } as const;
        const receipt = await billingService.findClaimablePayment(db, plan);
        expect(receipt?.paymentId).toBe(paymentId);
        return billingService.activateSubscriptionForPayment(db, {
          ...plan,
          paymentId,
          amountPaid: receipt!.amount,
          billingCycle: receipt!.billingCycle,
        });
      });
    }

    const first = await purchase(6);
    expect(first?.billing_cycle).toBe('biannual');
    expect(Number(first?.monthly_fee)).toBe(monthly);
    // Set a January anniversary and a clamped February boundary in a future leap year.
    await rawQuery(
      `UPDATE subscriptions SET started_at='2024-01-31 00:00+03',
      next_billing_date='2096-02-29', expires_at='2096-02-29 00:00+03', grace_period_days=2 WHERE id=$1`,
      [first!.id],
    );
    const renewed = await purchase(1);
    expect(renewed?.next_billing_date?.toISOString()).toBe('2096-03-31T00:00:00.000Z');
    expect(renewed?.expires_at?.toISOString()).toBe('2096-03-30T21:00:00.000Z');
    expect(renewed?.grace_period_days).toBe(2);
    const following = await purchase(6);
    expect(following?.next_billing_date?.toISOString()).toBe('2096-09-30T00:00:00.000Z');

    await rawQuery(`UPDATE subscriptions SET expires_at=now()-interval '10 days' WHERE id=$1`, [following!.id]);
    const restarted = await purchase(1);
    const [today] = await rawQuery(
      `SELECT ((now() AT TIME ZONE 'Africa/Nairobi')::date + interval '1 month')::date::text AS due`,
    );
    expect(restarted?.next_billing_date?.toISOString().slice(0, 10)).toBe(today.due);
  });

  it('refuses an overstated amount even when it would cover a full year', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', fee);
    await expect(
      withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          paymentId,
          planType: 'growth',
          product: 'kitabu_yetu',
          amountPaid: fee * 12,
          billingCycle: 'annual',
        }),
      ),
    ).rejects.toThrow(/does not match/);
    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('starter');
  });

  it('activates the plan that was actually paid for', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', fee);

    const sub = await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );

    expect(sub?.plan_type).toBe('growth');
    expect(sub?.status).toBe('active');
    expect(sub?.payment_id).toBe(paymentId);
    expect(Number(sub?.monthly_fee)).toBe(fee);
  });

  it('refuses to activate when the amount paid does not cover the plan', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.premium;
    const paymentId = await payFor(groupId, 'premium', 'kitabu_yetu', fee - 1);

    await expect(
      withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          planType: 'premium',
          product: 'kitabu_yetu',
          paymentId,
          amountPaid: fee - 1,
        }),
      ),
    ).rejects.toThrow(/does not cover/i);

    // Crucially the existing plan was NOT cancelled on the way to failing: the
    // fee checks run before any mutation, so a refused activation leaves the
    // group exactly where it was rather than stranding it with nothing.
    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('starter');
  });

  it('refuses to sell the negotiated enterprise tier through self-serve payment', async () => {
    const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', 100_000);

    await expect(
      withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          planType: 'enterprise',
          product: 'kitabu_yetu',
          paymentId,
          amountPaid: 100_000,
        }),
      ),
    ).rejects.toThrow(/not self-serve/i);

    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('starter');
  });

  it('is exactly-once per payment — a replayed callback must not re-activate', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', fee);

    const first = await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );
    expect(first).not.toBeNull();

    // Safaricom replays, or the client claims the payment the callback already
    // consumed. Must be a no-op, NOT a second subscription and NOT a
    // re-cancellation of the plan just activated.
    const second = await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );
    expect(second).toBeNull();

    const active = await rawQuery(
      `SELECT id FROM subscriptions WHERE group_id = $1 AND product = 'kitabu_yetu' AND status = 'active'`,
      [groupId],
    );
    expect(active).toHaveLength(1);
    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('growth');
  });

  it('one payment cannot buy two plans', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.premium;
    const paymentId = await payFor(groupId, 'premium', 'kitabu_yetu', fee);

    await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'premium',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );

    // Re-presenting the same receipt for a different plan is the obvious
    // attack once activation is driven by a payment id.
    const again = await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );
    expect(again).toBeNull();
    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('premium');
  });

  it('findClaimablePayment ignores payments already consumed', async () => {
    const fee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', fee);

    const before = await withAdminDb((db) =>
      billingService.findClaimablePayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
      }),
    );
    expect(before?.paymentId).toBe(paymentId);

    await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId,
        amountPaid: fee,
      }),
    );

    const after = await withAdminDb((db) =>
      billingService.findClaimablePayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
      }),
    );
    expect(after).toBeNull();
  });

  it('will not claim a payment made for a different plan', async () => {
    await payFor(groupId, 'starter', 'kitabu_yetu', PLAN_MONTHLY_FEES.kitabu_yetu.starter);

    // Paying for starter must not be claimable as premium — otherwise the
    // cheapest plan buys the dearest one.
    const claim = await withAdminDb((db) =>
      billingService.findClaimablePayment(db, {
        groupId,
        planType: 'premium',
        product: 'kitabu_yetu',
      }),
    );
    expect(claim).toBeNull();
  });

  it('activating one product leaves the other product untouched', async () => {
    const kyFee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
    const crFee = PLAN_MONTHLY_FEES.chama_reminder.growth;

    const crPayment = await payFor(groupId, 'growth', 'chama_reminder', crFee);
    await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'chama_reminder',
        paymentId: crPayment,
        amountPaid: crFee,
      }),
    );

    const kyPayment = await payFor(groupId, 'growth', 'kitabu_yetu', kyFee);
    await withAdminDb((db) =>
      billingService.activateSubscriptionForPayment(db, {
        groupId,
        planType: 'growth',
        product: 'kitabu_yetu',
        paymentId: kyPayment,
        amountPaid: kyFee,
      }),
    );

    expect((await activeSub(groupId, 'chama_reminder'))?.plan_type).toBe('growth');
    expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('growth');
  });

  it('prices the two products differently', () => {
    // Guards the commercial numbers themselves: these are what the callback
    // verifies a payment against, so a silent edit here sells plans at the
    // wrong price.
    expect(PLAN_MONTHLY_FEES.kitabu_yetu).toMatchObject({
      starter: 150,
      growth: 300,
      premium: 500,
      enterprise: 0,
    });
    expect(PLAN_MONTHLY_FEES.chama_reminder).toMatchObject({
      starter: 100,
      growth: 250,
      premium: 400,
      enterprise: 0,
    });
  });

  describe('billing cycles (migration 155)', () => {
    // The property this whole block exists to pin: admin.service.ts and
    // getBillingOverview both SUM(monthly_fee) FILTER (WHERE status='active')
    // for MRR. If an annual subscription's full year's charge ever landed in
    // that column, MRR would read up to 12x too high the moment it activated —
    // the exact "engine reads a stored value differently than every other
    // reader of it" failure mode migration 148 fixed for loan interest.
    it('stores the normalized monthly rate in monthly_fee, never the full cycle charge', async () => {
      const monthlyRate = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
      const annualCharge = monthlyRate * 12;
      const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', annualCharge);

      const sub = await withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          planType: 'growth',
          product: 'kitabu_yetu',
          paymentId,
          amountPaid: annualCharge,
          billingCycle: 'annual',
        }),
      );

      expect(Number(sub?.monthly_fee)).toBe(monthlyRate);
      expect(sub?.billing_cycle).toBe('annual');
    });

    it('sets next_billing_date a full cycle out, not always one month', async () => {
      const monthlyRate = PLAN_MONTHLY_FEES.kitabu_yetu.starter;
      const quarterlyCharge = monthlyRate * 3;
      const paymentId = await payFor(groupId, 'starter', 'kitabu_yetu', quarterlyCharge);

      const sub = await withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          planType: 'starter',
          product: 'kitabu_yetu',
          paymentId,
          amountPaid: quarterlyCharge,
          billingCycle: 'quarterly',
        }),
      );

      const [expected] = await rawQuery(
        `SELECT ((started_at AT TIME ZONE 'Africa/Nairobi')::date + interval '3 months')::date::text AS due
         FROM subscriptions WHERE id=$1`,
        [sub!.id],
      );
      expect(sub!.next_billing_date!.toISOString().slice(0, 10)).toBe(expected.due);
    });

    it('refuses a cycle the payment does not actually cover', async () => {
      const monthlyRate = PLAN_MONTHLY_FEES.kitabu_yetu.premium;
      // Paid for one month, but requesting the annual cycle (12x the price).
      const paymentId = await payFor(groupId, 'premium', 'kitabu_yetu', monthlyRate);

      await expect(
        withAdminDb((db) =>
          billingService.activateSubscriptionForPayment(db, {
            groupId,
            planType: 'premium',
            product: 'kitabu_yetu',
            paymentId,
            amountPaid: monthlyRate,
            billingCycle: 'annual',
          }),
        ),
      ).rejects.toThrow(/does not cover/i);

      expect((await activeSub(groupId, 'kitabu_yetu'))?.plan_type).toBe('starter');
    });

    it('defaults to monthly when billingCycle is omitted — pre-155 callers unchanged', async () => {
      const fee = PLAN_MONTHLY_FEES.kitabu_yetu.growth;
      const paymentId = await payFor(groupId, 'growth', 'kitabu_yetu', fee);

      const sub = await withAdminDb((db) =>
        billingService.activateSubscriptionForPayment(db, {
          groupId,
          planType: 'growth',
          product: 'kitabu_yetu',
          paymentId,
          amountPaid: fee,
        }),
      );

      expect(sub?.billing_cycle).toBe('monthly');
      expect(Number(sub?.monthly_fee)).toBe(fee);
    });
  });
});
