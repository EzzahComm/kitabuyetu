export const rotaryLabels = {
  subscription: 'Annual subscriptions',
  fellowship: 'Fellowship contributions',
  fine: 'Fines',
  happy_dollar: 'Happy Dollar',
  project: 'Project fundraising',
};
export type RotaryKind = keyof typeof rotaryLabels;
export type RotaryTotal = { plan_id: string; year: number; billed: string; matched: string };
export type DuesPlan = {
  rotary_kind?: RotaryKind | null;
  project_id?: string | null;
  fundraising_goal?: string | null;

  id: string;
  name: string;
  first_due: string;
  cadence: 'once' | 'monthly' | 'quarterly' | 'yearly';
  amount: string;
  active: boolean;
};
export type DuesInvoice = {
  happy?: boolean;
  happy_receipt?: string | null;
  happy_date?: string | null;
  happy_status?: 'paid' | 'pending' | 'review' | 'failed' | null;
  id: string;
  description: string;
  amount: string;
  due_date: string;
  issued: string;
  balance: string;
  voided: boolean;
  overdue: boolean;
  disputed: boolean;
};
export type DuesReceipt = { id: string; receipt: string; date: string; amount: string; available: string };
export type DuesMatch = {
  id: string;
  invoice_id: string;
  receipt: string;
  amount: string;
  state: 'matched' | 'reversed' | 'inactive';
};
export type DuesBook = {
  rotary?: {
    campaigns: { id: string; title: string; slug: string; status: string }[];
    guests: {
      id: string;
      plan_id: string;
      guest_name: string;
      amount: string;
      donation_id: string | null;
      receipt: string | null;
      year: number;
    }[];
    projects: { id: string; name: string }[];
    totals: RotaryTotal[];
  };
  group: string;
  plans: DuesPlan[];
  members: { id: string; name: string; active: boolean; outstanding: string }[];
  invoices: DuesInvoice[];
  receipts: DuesReceipt[];
  matches: DuesMatch[];
};

// Derive every date from the anchor so February cannot shift March's due day.
export function dueDate(plan: Pick<DuesPlan, 'first_due' | 'cadence'>, cycle: number) {
  const [year, month, day] = plan.first_due.split('-').map(Number);
  const index = month - 1 + cycle * { once: 0, monthly: 1, quarterly: 3, yearly: 12 }[plan.cadence];
  const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, index, Math.min(day, last))).toISOString().slice(0, 10);
}
export function cents(amount: string) {
  const [units, fraction = ''] = amount.split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}
export function oldestFirst(available: string, invoices: DuesInvoice[]) {
  let left = cents(available);
  const result: Record<string, string> = {};
  for (const invoice of invoices) {
    if (invoice.happy || invoice.voided || invoice.disputed || left <= 0) continue;
    const take = Math.min(left, cents(invoice.balance));
    if (take > 0) result[invoice.id] = (take / 100).toFixed(2);
    left -= take;
    if (Object.keys(result).length === 100) break;
  }
  return result;
}
