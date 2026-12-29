export const reviewFilters = ['stale', 'unmatched', 'failed'] as const;
export type PaymentFilter = 'mine' | (typeof reviewFilters)[number];
export type PaymentAttempt = {
  id: string;
  reference: string;
  amount: string;
  scheme: string;
  started: string;
  state: 'pending' | 'credited' | 'cancelled' | 'timeout' | 'reversed' | 'initiated' | (typeof reviewFilters)[number];
};
export type PaymentPage = { items: PaymentAttempt[]; more: boolean };
