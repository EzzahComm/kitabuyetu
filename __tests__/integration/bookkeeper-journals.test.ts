import { GET } from '@/app/api/v1/accounting/journals/route';
import { withAdminDb } from '@/lib/db';
import { accountingService, postSystemJournal } from '@/lib/services/accounting.service';
import { addGroupOfficer, createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { buildRequest, authHeaders } from './helpers/request';

// Read each ledger state directly, without waiting for the report cache TTL.
jest.mock('@/lib/redis', () => ({
  ...jest.requireActual('@/lib/redis'),
  cached: (_key: string, _ttl: number, read: () => Promise<unknown>) => read(),
}));

beforeEach(resetDatabase);
afterAll(resetDatabase);

const day = '2024-02-29';
async function setup() {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  const accounts = await rawQuery<{ id: string; account_code: string }>(
    "SELECT id,account_code FROM accounts WHERE group_id=$1 AND account_code IN ('5001','2001')",
    [groupId],
  );
  const ids = new Map(accounts.map((a) => [a.account_code, a.id]));
  const draft = await accountingService.createJournalEntry(ctx, {
    entryDate: day,
    description: 'Accrued expenses',
    lines: [
      { accountId: ids.get('5001')!, debit: 120.25, credit: 0 },
      { accountId: ids.get('2001')!, debit: 0, credit: 120.25 },
    ],
  });
  const checker = { groupId, userId: await addGroupOfficer(groupId, officerId, 'chairperson'), role: 'chairperson' };
  return { ctx, draft, checker };
}

it('lists the stored journal description, day and line count for the officer', async () => {
  const { ctx, draft } = await setup();
  const headers = authHeaders({ ...ctx, permissions: ['accounting.manage'] });
  const response = await GET(buildRequest('/api/v1/accounting/journals', { headers }));
  expect(response.status).toBe(200);
  expect((await response.json()).data.items).toMatchObject([
    { id: draft.id, entryDate: day, memo: 'Accrued expenses', lineCount: 2 },
  ]);
});

it('keeps the entry and its lines on leap day through posting and voiding', async () => {
  const { ctx, draft, checker } = await setup();
  const posted = await accountingService.postJournalEntry(checker, draft.id);
  const voided = await accountingService.voidJournalEntry(ctx, draft.id, { reason: 'Correct the accrual' });
  for (const row of [draft, ...draft.lines, posted, voided]) {
    expect(row.entry_date.toJSON()).toBe(day + 'T00:00:00.000Z');
  }
  const [stored] = await rawQuery<{ posted_at: Date; voided_at: Date }>(
    'SELECT posted_at,voided_at FROM journal_entries WHERE id=$1',
    [draft.id],
  );
  expect(posted.posted_at).toEqual(stored.posted_at);
  expect(voided.voided_at).toEqual(stored.voided_at);
});

it('reconciles debit and credit totals with only posted accruals across month end', async () => {
  const { ctx, draft, checker } = await setup();
  async function checkTrial(amount: number) {
    const rows = await accountingService.getTrialBalance(ctx);
    const expense = rows.find((r) => r.accountCode === '5001')!;
    const payable = rows.find((r) => r.accountCode === '2001')!;
    expect([expense.totalDebits, payable.totalCredits, expense.netBalance, payable.netBalance].map(Number)).toEqual([
      amount,
      amount,
      amount,
      amount,
    ]);
  }
  await checkTrial(0);
  await accountingService.postJournalEntry(checker, draft.id);
  await checkTrial(120.25);
  const next = '2024-03-01';
  for (const [entryDate, isTest] of [
    [day, true],
    [next, false],
  ] as const) {
    const id = await withAdminDb((db) =>
      postSystemJournal(
        db,
        ctx.groupId,
        ctx.userId,
        'Accrual fixture',
        [
          { accountCode: '5001', debit: 50 },
          { accountCode: '2001', credit: 50 },
        ],
        { entryDate, isTest },
      ),
    );
    expect(id).toBeTruthy();
  }
  await checkTrial(170.25);
  expect((await accountingService.getProfitAndLoss(ctx, day, day)).totalExpenses).toBe('120.25');
  expect((await accountingService.getProfitAndLoss(ctx, next, next)).totalExpenses).toBe('50.00');
  expect((await accountingService.getBalanceSheet(ctx, day)).totalLiabilities).toBe('120.25');
  expect((await accountingService.getEquityChanges(ctx, day, day)).periodNetProfit).toBe('-120.25');
  await accountingService.voidJournalEntry(ctx, draft.id, { reason: 'Reverse the accrual' });
  await checkTrial(50);
  expect((await accountingService.getProfitAndLoss(ctx, day, day)).totalExpenses).toBe('0.00');
});

it('carries opening balances forward and excludes sandbox and later M-Pesa postings', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  for (const [entryDate, amount, isTest] of [
    ['2024-02-28', 100, false],
    [day, 20.25, false],
    [day, 50, true],
    ['2024-03-01', 40, false],
  ] as const) {
    const id = await withAdminDb((db) =>
      postSystemJournal(
        db,
        groupId,
        officerId,
        'Synthetic M-Pesa equity posting',
        [
          { accountCode: '1001', debit: amount },
          { accountCode: '3001', credit: amount },
        ],
        { entryDate, isTest },
      ),
    );
    expect(id).toBeTruthy();
  }
  expect(await accountingService.getCashFlowStatement(ctx, day, day)).toMatchObject({
    openingCash: '100.00',
    netFinancing: '20.25',
    closingCash: '120.25',
    reconciles: true,
  });
  expect(await accountingService.getEquityChanges(ctx, day, day)).toMatchObject({
    totalOpening: '100.00',
    totalClosing: '120.25',
  });
  expect(await accountingService.getBalanceSheet(ctx, day)).toMatchObject({
    totalAssets: '120.25',
    totalEquity: '120.25',
  });
});
