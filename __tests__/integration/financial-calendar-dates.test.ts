import { contributionsService } from '@/lib/services/contributions.service';
import { billingService } from '@/lib/services/billing.service';
import { sendOverdueInvoiceReminders } from '@/lib/services/billing-email.service';
import { sendTemplatedEmail } from '@/lib/services/email.service';
import { reportsService } from '@/lib/services/reports.service';
import { createTestGroup } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

jest.mock('@/lib/services/email.service', () => ({ sendTemplatedEmail: jest.fn() }));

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

it('sums rounded decimal lines and only marks unpaid past-due invoices overdue', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  await rawQuery('INSERT INTO billing_accounts (group_id) VALUES ($1) ON CONFLICT DO NOTHING', [groupId]);
  const line = { description: 'Half unit', quantity: 0.5, unitPrice: 2.01 };
  const invoice = await billingService.generateInvoice(ctx, [line, line], 0);
  expect(invoice.total_amount).toBe('2.02');
  expect(invoice.subtotal).toBe('2.02');
  expect(await rawQuery('SELECT total FROM invoice_items WHERE invoice_id=$1', [invoice.id])).toEqual([
    { total: '1.01' },
    { total: '1.01' },
  ]);
  const overdue = async () => (await billingService.listInvoices(ctx)).find((i) => i.id === invoice.id)?.is_overdue;
  expect(await overdue()).toBe(false);
  await rawQuery('UPDATE invoices SET due_date=due_date-1, paid_amount=1 WHERE id=$1', [invoice.id]);
  expect(await overdue()).toBe(true);
  await rawQuery('UPDATE invoices SET paid_amount=total_amount WHERE id=$1', [invoice.id]);
  expect(await overdue()).toBe(false);
});

it('reminds for the unpaid balance only, retries a failed delivery and stops after settlement', async () => {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const ctx = { groupId, userId: officerId, role: 'treasurer' };
  await rawQuery("UPDATE members SET email='treasurer@example.test' WHERE id=$1", [officerId]);
  await rawQuery('INSERT INTO billing_accounts (group_id) VALUES ($1) ON CONFLICT DO NOTHING', [groupId]);
  const invoice = await billingService.generateInvoice(
    ctx,
    [{ description: 'Service', quantity: 1, unitPrice: 500 }],
    0,
  );
  const delivery = jest.mocked(sendTemplatedEmail);
  delivery
    .mockResolvedValueOnce({ success: false, provider: 'none' })
    .mockResolvedValue({ success: true, provider: 'none' });
  const level = async () =>
    (await rawQuery('SELECT overdue_notice_level FROM invoices WHERE id=$1', [invoice.id]))[0].overdue_notice_level;

  await rawQuery('UPDATE invoices SET due_date=due_date-2, paid_amount=125.25 WHERE id=$1', [invoice.id]);
  await sendOverdueInvoiceReminders();
  expect(delivery).not.toHaveBeenCalled();
  await rawQuery('UPDATE invoices SET due_date=due_date-1 WHERE id=$1', [invoice.id]);
  await sendOverdueInvoiceReminders();
  expect(delivery).toHaveBeenCalledWith(
    expect.objectContaining({
      templateKey: 'invoice_overdue_1',
      referenceId: invoice.id,
      to: 'treasurer@example.test',
      vars: expect.objectContaining({ amountDue: '374.75', daysOverdue: '3' }),
    }),
  );
  expect(await level()).toBe(0);
  await sendOverdueInvoiceReminders();
  expect(await level()).toBe(1);
  await sendOverdueInvoiceReminders();
  await rawQuery('UPDATE invoices SET due_date=due_date-5, paid_amount=total_amount WHERE id=$1', [invoice.id]);
  await sendOverdueInvoiceReminders();
  expect(delivery).toHaveBeenCalledTimes(2);
});
