import { contributionsService } from '@/lib/services/contributions.service';
import { billingService } from '@/lib/services/billing.service';
import { reportsService } from '@/lib/services/reports.service';
import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

beforeEach(resetDatabase);
afterAll(resetDatabase);

it('keeps leap-day obligations aligned with the single-day contribution report', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  const day = '2024-02-29';
  const created = await contributionsService.create(ctx, {
    memberId: officerId,
    amount: 125,
    contributionDate: day,
    dueDate: '2024-03-01',
  });
  const updated = await contributionsService.update(ctx, created.id, { notes: 'Leap day' });
  const detail = await contributionsService.getById(ctx, created.id);
  const page = await contributionsService.list(ctx, { page: 1, limit: 10, from: day, to: day, sortDir: 'desc' });
  for (const row of [created, updated, detail, page.items[0]]) {
    expect(row.contribution_date.toJSON()).toBe('2024-02-29T00:00:00.000Z');
    expect(row.due_date?.toJSON()).toBe('2024-03-01T00:00:00.000Z');
  }
  const report = await reportsService.contributionSummary(ctx, day, day);
  expect(report.totals.pending_count).toBe(1);
  expect(Number(report.totals.total_pending)).toBe(125);
});

it('returns invoice and subscription dates on their stored days without shifting timestamps', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  await rawQuery('INSERT INTO billing_accounts (group_id) VALUES ($1) ON CONFLICT DO NOTHING', [groupId]);
  const invoice = await billingService.generateInvoice(ctx, [{ description: 'Test', quantity: 1, unitPrice: 10 }]);
  const [stored] = await rawQuery<{ issued: string; due: string; created: Date }>(
    'SELECT invoice_date::text AS issued, due_date::text AS due, created_at AS created FROM invoices WHERE id=$1',
    [invoice.id],
  );
  const listed = await billingService.listInvoices(ctx);
  for (const row of [invoice, listed.find((i) => i.id === invoice.id)!]) {
    expect(row.invoice_date.toJSON()).toBe(stored.issued + 'T00:00:00.000Z');
    expect(row.due_date.toJSON()).toBe(stored.due + 'T00:00:00.000Z');
    expect(row.created_at).toEqual(stored.created);
  }
  await rawQuery("UPDATE subscriptions SET next_billing_date='2028-01-01' WHERE group_id=$1", [groupId]);
  expect((await billingService.getSubscription(ctx))?.next_billing_date?.toJSON()).toBe('2028-01-01T00:00:00.000Z');
});
