import { randomUUID } from 'node:crypto';
import { GET, POST } from '@/app/api/v1/accounting/dues/route';
import { duesBook, updateDues } from '@/lib/services/dues.service';
import { budgetService } from '@/lib/services/budget.service';
import { postContributionJournal } from '@/lib/services/accounting.service';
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

it('splits a posted receipt atomically, handles concurrent retries and reversals, and never reposts cash', async () => {
  const { ctx, member, issue } = await setup();
  const { groupId: g, userId: u } = ctx;
  await addGroupOfficer(g, u, 'member');
  await updateDues(ctx, issue);
  await updateDues(ctx, { ...issue, cycle: 1 });
  const receipt = randomUUID().slice(0, 10);
  const [payment] = await rawQuery<{ id: string }>(
    `INSERT INTO payments(group_id,amount,status,payment_method,allocation_status,mpesa_receipt_number,channel) VALUES($1,150.15,'completed','mpesa','allocated',$2,'paybill') RETURNING id`,
    [g, receipt],
  );
  const [c] = await rawQuery<{ id: string }>(
    `INSERT INTO contributions(group_id,member_id,group_membership_id,amount,contribution_date,status,payment_method,mpesa_receipt_number,payment_id) VALUES ($1,$2,$3,150.15,'2027-02-02','completed','mpesa',$4,$5) RETURNING id`,
    [g, u, member, receipt, payment.id],
  );
  expect((await duesBook(ctx, member)).receipts).toHaveLength(0);
  await withAdminDb((db) =>
    postContributionJournal(db, {
      groupId: g,
      contributionId: c.id,
      amount: 150.15,
      entryDate: '2027-02-02',
      reference: receipt,
      createdBy: u,
      isTest: false,
    }),
  );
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
  expect(budget.lines[0].variance).toBe('-49.85');
  const revised = await budgetService.update(ctx, budget.id, {
    lines: [{ accountId: account.id, plannedAmount: 180.1 }],
  });
  expect(revised.lines[0].variance).toBe('-29.95');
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
    expectedAvailable: '150.15',
    lines: [
      { invoiceId: first.id, amount: '100.05' },
      { invoiceId: second.id, amount: '50.10' },
    ],
  };
  for (const line of [
    { invoiceId: second.id, amount: '50.11' },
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
  expect(paid.receipts).toHaveLength(0);
  expect(paid.members.find((m) => m.id === member)?.outstanding).toBe('49.95');
  await expect(updateDues(ctx, { action: 'void', invoiceId: second.id, reason: 'Still matched' })).rejects.toThrow();
  await expect(updateDues(ctx, match)).rejects.toThrow();
  await updateDues(ctx, {
    action: 'reverse',
    matchId: paid.matches.find((m) => m.invoice_id === first.id)!.id,
    reason: 'Wrong period',
  });
  expect((await duesBook(ctx, member)).receipts[0].available).toBe('100.05');
  await rawQuery("UPDATE payments SET status='reversed' WHERE id=$1", [payment.id]);
  const reversed = await duesBook(ctx, member);
  expect(reversed.invoices.map((i) => i.balance)).toEqual(['100.05', '100.05']);
  expect(reversed.receipts).toHaveLength(0);
  expect(reversed.invoices[1].disputed).toBe(true);
  expect(reversed.members.find((m) => m.id === member)?.outstanding).toBe('200.10');
  const [ledger] = await rawQuery(
    'SELECT SUM(debit)::text dr,SUM(credit)::text cr FROM journal_lines WHERE group_id=$1',
    [g],
  );
  expect(ledger).toEqual({ dr: '150.15', cr: '150.15' });
});
