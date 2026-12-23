import { dueDate, oldestFirst, type DuesInvoice } from '@/lib/utils/dues';
import { duesAction } from '@/lib/validators/dues.schema';
import { BudgetLineInputSchema } from '@/lib/validators/budget.schema';

it('uses the original day for short months, quarters and leap years', () => {
  const plan = { first_due: '2028-01-31', cadence: 'monthly' as const };
  expect(dueDate(plan, 1)).toBe('2028-02-29');
  expect(dueDate(plan, 2)).toBe('2028-03-31');
  expect(dueDate({ ...plan, cadence: 'quarterly' }, 1)).toBe('2028-04-30');
  expect(dueDate({ first_due: '2028-02-29', cadence: 'yearly' }, 1)).toBe('2029-02-28');
  expect(dueDate({ ...plan, cadence: 'once' }, 0)).toBe(plan.first_due);
});
it('suggests exact splits, skipping void and disputed items and leaving surplus unmatched', () => {
  const bill = {
    id: 'a',
    description: 'dues',
    balance: '50.05',
    amount: '50.05',
    voided: false,
    disputed: false,
    overdue: false,
    due_date: '2027-01-03',
    issued: '2027-01-01',
  } satisfies DuesInvoice;
  const invoices = [
    { ...bill, id: 'v', voided: true },
    { ...bill, id: 'x', disputed: true },
    bill,
    { ...bill, id: 'b' },
  ];
  expect(oldestFirst('70.06', invoices)).toEqual({ a: '50.05', b: '20.01' });
  expect(oldestFirst('120', invoices)).toEqual({ a: '50.05', b: '50.05' });
});
it('rejects sub-cent plans and budget lines', () => {
  expect(
    duesAction.safeParse({ action: 'create', name: 'Plan', amount: '1.001', cadence: 'once', firstDue: '2027-01-01' })
      .success,
  ).toBe(false);
  expect(BudgetLineInputSchema.safeParse({ accountId: crypto.randomUUID(), plannedAmount: 0.001 }).success).toBe(false);
});
