import { z } from 'zod/v3';

export const beneficiaryAction = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('add'),
      fullName: z.string().trim().min(2).max(120),
      relationship: z.string().trim().min(2).max(60),
    })
    .strict(),
  z.object({ action: z.literal('archive'), id: z.string().uuid() }).strict(),
]);
export type Beneficiary = { id: string; full_name: string; relationship: string };
export type Account = { member_name: string; start_month: string; today: string; paid: string; monthly_due: string };
export function schedule(account: Account) {
  const month = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
  const elapsed = month(account.today) - month(account.start_month);
  const due = Math.round(Number(account.monthly_due) * 100);
  const paid = Math.round(Number(account.paid) * 100);
  const previous = Math.max(0, elapsed) * due;
  const expected = Math.max(0, elapsed + 1) * due;
  const next = Math.max(month(account.start_month) + Math.floor(paid / due), month(account.today));
  const deadline =
    next >= 120000
      ? 'Paid ahead'
      : new Date(Date.UTC(Math.floor(next / 12), (next % 12) + 1, 0)).toISOString().slice(0, 10);
  return {
    arrears: Math.max(previous - paid, 0) / 100,
    outstanding: Math.max(expected - paid, 0) / 100,
    credit: Math.max(paid - expected, 0) / 100,
    deadline,
  };
}
