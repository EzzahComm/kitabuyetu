import type { TenantContext } from '@/lib/db';
import { analyticsService } from '@/lib/services/analytics.service';
import type { AnalyticsPeriod } from '@/lib/validators/analytics.schema';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { addGroupOfficer, createTestGroup } from './helpers/fixtures';

jest.mock('@/lib/redis', () => ({
  ...jest.requireActual('@/lib/redis'),
  cached: (_key: string, _ttl: number, read: () => Promise<unknown>) => read(),
}));

let ctx: TenantContext;

beforeAll(resetDatabase);
afterAll(resetDatabase);

beforeEach(async () => {
  const { groupId, officerId } = await createTestGroup();
  ctx = { groupId, userId: officerId, role: 'treasurer' };
});

function summary(period: AnalyticsPeriod = '12mo') {
  return analyticsService.getExecutiveSummary(ctx, period);
}

async function addContributions(
  rows: { amount: number; daysAgo: number; status?: 'completed' | 'pending' | 'cancelled' }[],
  tenant = ctx,
) {
  await rawQuery(
    `INSERT INTO contributions (group_id, member_id, group_membership_id, amount, status, contribution_date)
     SELECT gm.group_id, gm.member_id, gm.id, entry.amount,
            COALESCE(entry.status, 'completed')::contribution_status, CURRENT_DATE - entry."daysAgo"
     FROM group_members gm
     CROSS JOIN jsonb_to_recordset($3::jsonb) AS entry(amount numeric, "daysAgo" int, status text)
     WHERE gm.group_id = $1 AND gm.member_id = $2`,
    [tenant.groupId, tenant.userId, JSON.stringify(rows)],
  );
}

async function addLoans(
  rows: { principal: number; outstanding: number; daysOverdue: number; status: 'active' | 'disbursed' | 'completed' }[],
) {
  await rawQuery(
    `WITH seeded_loans AS (
       INSERT INTO loans (group_id, member_id, group_membership_id, principal_amount, interest_rate,
                          loan_term_months, outstanding_balance, next_payment_date, status)
       SELECT gm.group_id, gm.member_id, gm.id, entry.principal, 0, 12,
              entry.outstanding, CURRENT_DATE - entry."daysOverdue", entry.status::loan_status
       FROM group_members gm
       CROSS JOIN jsonb_to_recordset($3::jsonb) AS entry(
         principal numeric, outstanding numeric, "daysOverdue" int, status text
       )
       WHERE gm.group_id = $1 AND gm.member_id = $2
       RETURNING id, group_id, principal_amount
     )
     INSERT INTO loan_funding_splits (group_id, loan_id, funding_source_id, amount)
     SELECT loan.group_id, loan.id, source.id, loan.principal_amount
     FROM seeded_loans loan
     JOIN group_funding_sources source ON source.group_id = loan.group_id AND source.source_type = 'internal_savings'`,
    [ctx.groupId, ctx.userId, JSON.stringify(rows)],
  );
}

async function addShareHolding(code: string, quantity: number, parValue: number, currentValue: number | null) {
  await rawQuery(
    `WITH share_class AS (
       INSERT INTO share_classes (group_id, name, code, par_value, current_value)
       VALUES ($1, $3, $3, $4, $5) RETURNING id
     )
     INSERT INTO share_holdings (group_id, member_id, group_membership_id, share_class_id, quantity)
     SELECT gm.group_id, gm.member_id, gm.id, share_class.id, $6
     FROM group_members gm CROSS JOIN share_class
     WHERE gm.group_id = $1 AND gm.member_id = $2`,
    [ctx.groupId, ctx.userId, code, parValue, currentValue, quantity],
  );
}

it('sums completed contributions across all dates in the selected tenant', async () => {
  await addContributions([
    { amount: 300, daysAgo: 400 },
    { amount: 40, daysAgo: 0 },
    { amount: 900, daysAgo: 1, status: 'pending' },
    { amount: 800, daysAgo: 1, status: 'cancelled' },
  ]);
  const other = await createTestGroup();
  await addContributions([{ amount: 500, daysAgo: 0 }], {
    groupId: other.groupId,
    userId: other.officerId,
    role: 'treasurer',
  });

  expect((await summary()).contributions.totalAmount).toBe('340.00');
});

it('includes completed contributions on the period start and excludes the preceding day', async () => {
  await addContributions([
    { amount: 90, daysAgo: 31 },
    { amount: 20, daysAgo: 30 },
    { amount: 30, daysAgo: 0 },
    { amount: 100, daysAgo: 30, status: 'pending' },
  ]);

  expect((await summary('30d')).contributions).toMatchObject({ periodAmount: '50.00', periodCount: 2 });
});

it('counts active or disbursed loans due before today as overdue', async () => {
  await addLoans([
    { principal: 100, outstanding: 80, daysOverdue: 1, status: 'active' },
    { principal: 100, outstanding: 70, daysOverdue: 2, status: 'disbursed' },
    { principal: 100, outstanding: 60, daysOverdue: 0, status: 'active' },
    { principal: 100, outstanding: 50, daysOverdue: -1, status: 'active' },
    { principal: 100, outstanding: 0, daysOverdue: 2, status: 'completed' },
  ]);

  expect((await summary()).loans.overdueCount).toBe(2);
});

it('uses outstanding balances after partial repayments and excludes closed loans', async () => {
  await addLoans([
    { principal: 500, outstanding: 325, daysOverdue: -1, status: 'active' },
    { principal: 200, outstanding: 125, daysOverdue: -1, status: 'disbursed' },
    { principal: 900, outstanding: 0, daysOverdue: 1, status: 'completed' },
  ]);

  expect((await summary()).loans).toMatchObject({
    activeCount: 2,
    activePrincipal: '700.00',
    outstandingBalance: '450.00',
  });
});

it('places the last day of one month and the first day of the next in distinct buckets', async () => {
  const [dates] = await rawQuery<{ previousMonth: string; thisMonth: string; daysIntoMonth: number }>(`
    SELECT (date_trunc('month', CURRENT_DATE) - interval '1 month')::date::text AS "previousMonth",
           date_trunc('month', CURRENT_DATE)::date::text AS "thisMonth",
           extract(day FROM CURRENT_DATE)::int - 1 AS "daysIntoMonth"`);
  await addContributions([
    { amount: 70, daysAgo: dates.daysIntoMonth + 1 },
    { amount: 80, daysAgo: dates.daysIntoMonth },
    { amount: 20, daysAgo: 0 },
    { amount: 90, daysAgo: 370 },
  ]);

  expect((await summary()).contributions.monthlyBuckets).toEqual([
    { bucket: dates.previousMonth, amount: '70.00', count: 1 },
    { bucket: dates.thisMonth, amount: '100.00', count: 2 },
  ]);
});

it('calculates the welfare pool from welfare contributions and disbursements only', async () => {
  await rawQuery(
    `INSERT INTO welfare_pool_contributions (group_id, member_id, group_membership_id, amount, recorded_by)
     SELECT group_id, member_id, id, 250, member_id FROM group_members WHERE group_id = $1 AND member_id = $2`,
    [ctx.groupId, ctx.userId],
  );
  await rawQuery(
    `INSERT INTO welfare_requests (group_id, member_id, group_membership_id, request_type, title,
                                   amount_requested, amount_disbursed, status)
     SELECT gm.group_id, gm.member_id, gm.id, 'other', 'Synthetic request', 100, entry.paid,
            entry.status::welfare_request_status
     FROM group_members gm CROSS JOIN (VALUES ('disbursed', 80), ('pending', NULL), ('rejected', NULL)) entry(status, paid)
     WHERE gm.group_id = $1 AND gm.member_id = $2`,
    [ctx.groupId, ctx.userId],
  );
  await addContributions([{ amount: 1000, daysAgo: 0 }]);
  await addShareHolding('WELFARE-TEST', 10, 1, 20);

  const { welfare } = await summary();
  expect(Number(welfare.poolBalance)).toBe(170);
  expect(Number(welfare.totalDisbursed)).toBe(80);
  expect(welfare.pendingRequests).toBe(1);
});

it('derives financial health from completed contributions, share capital and open loan balances', async () => {
  await addContributions([
    { amount: 325, daysAgo: 0 },
    { amount: 900, daysAgo: 0, status: 'pending' },
  ]);
  await addShareHolding('HEALTH-TEST', 5, 10, 25);
  await addLoans([{ principal: 300, outstanding: 275, daysOverdue: 0, status: 'active' }]);

  expect((await summary()).financialHealth).toEqual({
    grossAssets: '450.00',
    liabilities: '275.00',
    netPosition: '175.00',
  });
});

it('aggregates only the latest credit score in each member’s tier', async () => {
  const otherMember = await addGroupOfficer(ctx.groupId, ctx.userId, 'member');
  await rawQuery(
    `INSERT INTO credit_scores (group_id, member_id, computed_at, financial_score, overall_score, reliability_tier)
     VALUES ($1, $2, NOW() - interval '1 day', 30, 30, 'high_risk'),
            ($1, $2, NOW(), 80, 80, 'excellent'),
            ($1, $3, NOW(), 60, 60, 'good')`,
    [ctx.groupId, ctx.userId, otherMember],
  );

  expect((await summary()).creditScores).toEqual({
    scoredMembers: 2,
    averageOverall: '70.00',
    byTier: { excellent: 1, good: 1, fair: 0, poor: 0, high_risk: 0 },
  });
});

it('multiplies share quantities by current value, falling back to par value', async () => {
  await addShareHolding('CURRENT', 3, 100, 125);
  await addShareHolding('PAR', 10, 20, null);
  await addShareHolding('EMPTY', 0, 1000, 1000);

  expect((await summary()).shares).toMatchObject({ shareCapital: '575.00', sharesIssued: 13, shareholders: 1 });
});

it('reports declared and paid dividends separately and excludes cancelled declarations', async () => {
  await rawQuery(
    `INSERT INTO dividend_declarations (group_id, period_label, period_start, period_end, pool_amount, total_paid,
                                        status, declared_by, declared_at)
     VALUES ($1, 'Older paid', CURRENT_DATE, CURRENT_DATE, 500, 500, 'paid', $2, NOW() - interval '2 days'),
            ($1, 'Current approved', CURRENT_DATE, CURRENT_DATE, 400, 150, 'approved', $2, NOW() - interval '1 day'),
            ($1, 'Cancelled', CURRENT_DATE, CURRENT_DATE, 900, 250, 'cancelled', $2, NOW())`,
    [ctx.groupId, ctx.userId],
  );

  expect((await summary()).dividends).toMatchObject({
    totalDeclared: '900.00',
    totalPaid: '650.00',
    lastDeclarationLabel: 'Current approved',
  });
});
