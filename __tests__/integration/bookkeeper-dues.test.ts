import { randomUUID } from 'node:crypto';
import { GET, POST } from '@/app/api/v1/accounting/dues/route';
import { duesBook, updateDues } from '@/lib/services/dues.service';
import { budgetService } from '@/lib/services/budget.service';
import { accountingService, postContributionJournal, postSystemJournal } from '@/lib/services/accounting.service';
import { handleReversalResult } from '@/lib/services/mpesa-callbacks.service';
import { POST as createBudget } from '@/app/api/v1/accounting/budgets/route';
import { GET as getBudget, PATCH as updateBudget } from '@/app/api/v1/accounting/budgets/[id]/route';
import { POST as createJournal } from '@/app/api/v1/accounting/journals/route';
import { withAdminDb } from '@/lib/db';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { buildRequest, authHeaders } from './helpers/request';
import { rawQuery } from './helpers/db';
beforeEach(resetDatabase);
afterAll(resetDatabase);

async function setup() {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  await updateDues(ctx, {
    action: 'create',
    amount: '100.05',
    name: 'Club dues',
    cadence: 'monthly',
    firstDue: '2027-01-31',
  });
  const { members, plans } = await duesBook(ctx);
  const issue = {
    action: 'issue',
    planId: plans[0].id,
    cycle: 0,
    membershipId: null,
    expectedAmount: '100.05',
  } as const;
  return { ctx, member: members[0].id, issue };
}
it('issues a cycle once per active member, keeps invoice amounts and enforces permission and tenant boundaries', async () => {
  const { ctx, member, issue } = await setup();
  const other = await setup();
  const path = '/api/v1/accounting/dues';
  expect((await GET(buildRequest(path, { headers: authHeaders(ctx) }))).status).toBe(403);
  const headers = authHeaders({ ...ctx, permissions: ['accounting.manage'] });
  const post = (body: object) => POST(buildRequest(path, { headers, method: 'POST', body }));
  expect((await post({ ...issue, groupId: other.ctx.groupId })).status).toBe(422);
  expect((await post({ ...issue, planId: other.issue.planId })).status).toBe(409);
  expect((await post(issue)).status).toBe(200);
  expect((await updateDues(ctx, issue)).count).toBe(0);
  await expect(duesBook(other.ctx, member)).rejects.toThrow();
  await updateDues(ctx, { action: 'edit', planId: issue.planId, amount: '225', active: true });
  await expect(updateDues(ctx, { ...issue, cycle: 1 })).rejects.toThrow();
  await updateDues(ctx, { ...issue, cycle: 1, expectedAmount: '225' });
  const { invoices } = await duesBook(ctx, member);
  expect(invoices.map((i) => [i.due_date, i.balance])).toEqual([
    ['2027-01-31', '100.05'],
    ['2027-02-28', '225.00'],
  ]);
  await updateDues(ctx, { action: 'void', invoiceId: invoices[0].id, reason: 'Correction' });
  expect((await duesBook(ctx, member)).invoices[0].voided).toBe(true);
});

it('splits a posted M-Pesa receipt atomically and handles retries and reversals without reposting the payment', async () => {
  const { ctx, member, issue } = await setup();
  const { groupId: g, userId: u } = ctx;
  await addGroupOfficer(g, u, 'member');
  await updateDues(ctx, issue);
  await updateDues(ctx, { ...issue, cycle: 1 });
  const receipt = randomUUID().slice(0, 10);
  const [payment] = await rawQuery<{ id: string }>(
    `INSERT INTO payments(group_id,amount,status,payment_method,allocation_status,mpesa_receipt_number,channel) VALUES($1,160,'completed','mpesa','allocated',$2,'paybill') RETURNING id`,
    [g, receipt],
  );
  const [c] = await rawQuery<{ id: string }>(
    `INSERT INTO contributions(group_id,member_id,group_membership_id,amount,contribution_date,status,payment_method,mpesa_receipt_number,payment_id) VALUES ($1,$2,$3,160,'2027-02-02','completed','mpesa',$4,$5) RETURNING id`,
    [g, u, member, receipt, payment.id],
  );
  expect((await duesBook(ctx, member)).receipts).toHaveLength(0);
  await withAdminDb((db) =>
    postContributionJournal(db, {
      groupId: g,
      contributionId: c.id,
      amount: 160,
      entryDate: '2027-02-02',
      reference: receipt,
      createdBy: u,
      isTest: false,
    }),
  );
  const readLedger = () =>
    rawQuery(
      `SELECT a.account_code,SUM(jl.debit)::text AS debit,SUM(jl.credit)::text AS credit
       FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id
       WHERE jl.group_id=$1 GROUP BY a.account_code ORDER BY a.account_code`,
      [g],
    );
  const originalLedger = await readLedger();
  expect(originalLedger).toEqual([
    { account_code: '1001', debit: '160.00', credit: '0.00' },
    { account_code: '4001', debit: '0.00', credit: '160.00' },
  ]);
  const [account] = await rawQuery<{ id: string }>(
    "SELECT id FROM accounts WHERE group_id=$1 AND account_code='4001'",
    [g],
  );
  const budget = await budgetService.create(ctx, {
    name: 'Club budget',
    periodStart: '2027-01-01',
    periodEnd: '2027-12-31',
    lines: [{ accountId: account.id, plannedAmount: 200 }],
  });
  expect(budget.lines[0].variance).toBe('-40.00');
  const revised = await budgetService.update(ctx, budget.id, {
    lines: [{ accountId: account.id, plannedAmount: 180.1 }],
  });
  expect(revised.lines[0].variance).toBe('-20.10');
  expect((await budgetService.update(ctx, budget.id, { status: 'active' })).status).toBe('active');
  expect((await budgetService.update(ctx, budget.id, { status: 'closed' })).status).toBe('closed');
  const book = await duesBook(ctx, member);
  const [first, second] = book.invoices;
  const other = book.members.find((m) => m.id !== member)!;
  const wrong = (await duesBook(ctx, other.id)).invoices[0];
  const match = {
    action: 'allocate' as const,
    requestId: randomUUID(),
    contributionId: c.id,
    expectedAvailable: '160.00',
    lines: [
      { invoiceId: first.id, amount: '100.05' },
      { invoiceId: second.id, amount: '50.10' },
    ],
  };
  for (const line of [
    { invoiceId: second.id, amount: '59.96' },
    { invoiceId: wrong.id, amount: '50.10' },
  ]) {
    await expect(updateDues(ctx, { ...match, lines: [match.lines[0], line] })).rejects.toThrow();
    expect((await duesBook(ctx, member)).matches).toHaveLength(0);
  }
  const results = await Promise.allSettled([
    updateDues(ctx, match),
    updateDues(ctx, { ...match, requestId: randomUUID() }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const paid = await duesBook(ctx, member);
  expect(paid.invoices.map((i) => i.balance)).toEqual(['0.00', '49.95']);
  expect(paid.receipts).toEqual([expect.objectContaining({ available: '9.85' })]);
  expect(await readLedger()).toEqual(originalLedger);
  expect(paid.members.find((m) => m.id === member)?.outstanding).toBe('49.95');
  await expect(updateDues(ctx, { action: 'void', invoiceId: second.id, reason: 'Still matched' })).rejects.toThrow();
  await expect(updateDues(ctx, match)).rejects.toThrow();
  await updateDues(ctx, {
    action: 'reverse',
    matchId: paid.matches.find((m) => m.invoice_id === first.id)!.id,
    reason: 'Wrong period',
  });
  expect((await duesBook(ctx, member)).receipts[0].available).toBe('109.90');

  const conversationId = randomUUID();
  const reversalReceipt = `REV-${randomUUID().slice(0, 8)}`;
  await rawQuery(
    `INSERT INTO mpesa_reversals(group_id,original_receipt_number,originator_conversation_id,amount,requested_by)
     VALUES ($1,$2,$3,160,$4)`,
    [g, receipt, conversationId, u],
  );
  const callback = {
    Result: {
      ResultCode: 0,
      OriginatorConversationID: conversationId,
      ResultParameters: { ResultParameter: [{ Key: 'TransactionReceipt', Value: reversalReceipt }] },
    },
  };
  await Promise.all([handleReversalResult(callback, '127.0.0.1'), handleReversalResult(callback, '127.0.0.1')]);
  await handleReversalResult({ Result: { OriginatorConversationID: conversationId, ResultCode: 1 } }, '127.0.0.1');
  expect(await rawQuery('SELECT status FROM payments WHERE id=$1', [payment.id])).toEqual([{ status: 'reversed' }]);
  expect(
    await rawQuery('SELECT status,reversal_receipt FROM mpesa_reversals WHERE originator_conversation_id=$1', [
      conversationId,
    ]),
  ).toEqual([{ status: 'completed', reversal_receipt: reversalReceipt }]);
  expect(
    await rawQuery("SELECT id FROM audit_logs WHERE action='payment.reversed' AND resource_id=$1", [payment.id]),
  ).toHaveLength(1);
  const reversed = await duesBook(ctx, member);
  expect(reversed.invoices.map((i) => i.balance)).toEqual(['100.05', '100.05']);
  expect(reversed.receipts).toHaveLength(0);
  expect(reversed.invoices[1].disputed).toBe(true);
  expect(reversed.members.find((m) => m.id === member)?.outstanding).toBe('200.10');
  expect(await readLedger()).toEqual(originalLedger);
});

it('rejects manual deposits and expenditures against the legacy liquid account', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const headers = authHeaders({ groupId, userId: officerId, role: 'treasurer', permissions: ['accounting.manage'] });
  const accounts = await rawQuery<{ id: string; account_code: string }>(
    "SELECT id,account_code FROM accounts WHERE group_id=$1 AND account_code IN ('1001','4001','5001')",
    [groupId],
  );
  const accountIds = new Map(accounts.map((account) => [account.account_code, account.id]));
  for (const [debitCode, creditCode] of [
    ['1001', '4001'],
    ['5001', '1001'],
  ]) {
    const response = await createJournal(
      buildRequest('/api/v1/accounting/journals', {
        headers,
        method: 'POST',
        body: {
          entryDate: '2027-02-01',
          description: 'Attempted physical cash transaction',
          lines: [
            { accountId: accountIds.get(debitCode), debit: 100 },
            { accountId: accountIds.get(creditCode), credit: 100 },
          ],
        },
      }),
    );
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatch(/cashless policy/i);
  }
  expect(await rawQuery('SELECT id FROM journal_entries WHERE group_id=$1', [groupId])).toHaveLength(0);
});

it('reports only posted, in-period, non-test expense accruals and reflects a ledger correction after close', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  const [account] = await rawQuery<{ id: string }>(
    "SELECT id FROM accounts WHERE group_id=$1 AND account_code='5001'",
    [groupId],
  );
  const postAccrual = (entryDate: string, amount: number, isTest = false) =>
    withAdminDb((db) =>
      postSystemJournal(
        db,
        groupId,
        officerId,
        'Fixture expense accrued to accounts payable',
        [
          { accountCode: '5001', debit: amount },
          { accountCode: '2001', credit: amount },
        ],
        { entryDate, isTest },
      ),
    );
  const expense = await postAccrual('2027-02-28', 120.25);
  if (!expense) throw new Error('Expected a posted fixture expense');
  await postAccrual('2027-03-01', 300);
  await postAccrual('2027-02-14', 250, true);

  const headers = authHeaders({ ...ctx, permissions: ['accounting.manage'] });
  const path = '/api/v1/accounting/budgets';
  const created = await createBudget(
    buildRequest(path, {
      headers,
      method: 'POST',
      body: {
        name: 'February expenses',
        periodStart: '2027-02-01',
        periodEnd: '2027-02-28',
        lines: [{ accountId: account.id, plannedAmount: 100 }],
      },
    }),
  );
  expect(created.status).toBe(201);
  const { data: budget } = await created.json();
  expect(budget.lines).toEqual([expect.objectContaining({ actual_amount: '120.25', variance: '20.25' })]);

  const detail = `${path}/${budget.id}`;
  const params = { params: Promise.resolve({ id: budget.id }) };
  for (const status of ['active', 'closed']) {
    const updated = await updateBudget(buildRequest(detail, { headers, method: 'PATCH', body: { status } }), params);
    expect(updated.status).toBe(200);
    expect((await updated.json()).data.status).toBe(status);
  }
  await accountingService.voidJournalEntry(ctx, expense, { reason: 'Correct duplicate posting' });
  const result = await getBudget(buildRequest(detail, { headers }), params);
  expect(result.status).toBe(200);
  expect((await result.json()).data).toMatchObject({
    status: 'closed',
    lines: [expect.objectContaining({ actual_amount: '0', variance: '-100.00' })],
  });
});
