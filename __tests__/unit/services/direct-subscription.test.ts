import type { PoolClient } from 'pg';
import { activateSubscriptionFromSTK } from '@/lib/services/mpesa-stk.service';
import { billingService } from '@/lib/services/billing.service';
import { postTemplatedJournal } from '@/lib/services/posting-templates.service';
import { markSpineAllocated } from '@/lib/services/mpesa-spine.service';

jest.mock('@/lib/services/billing.service', () => ({ billingService: { activateSubscriptionForPayment: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({
  recordActivityInTx: jest.fn(),
  ActivityEventType: { SUBSCRIPTION_CREATED: 'subscription' },
}));
jest.mock('@/lib/services/posting-templates.service', () => ({ postTemplatedJournal: jest.fn() }));
jest.mock('@/lib/services/mpesa-spine.service', () => ({ markSpineAllocated: jest.fn(), IS_SANDBOX: false }));

beforeEach(() => {
  jest.clearAllMocks();
});
it.each(['direct', 'invoice', 'replay', 'missing chart', 'rejected', 'journal failure'])('handles %s', async (mode) => {
  const db = {
    query: jest
      .fn()
      .mockResolvedValue({ rows: [{ id: 'payment', invoice_id: mode === 'invoice' ? 'invoice' : null }] }),
  } as unknown as PoolClient;
  const activate = billingService.activateSubscriptionForPayment as jest.Mock;
  if (mode === 'rejected') activate.mockRejectedValueOnce(new Error('underpaid'));
  else activate.mockResolvedValueOnce(mode === 'replay' ? null : { id: 'subscription' });
  if (mode === 'journal failure') jest.mocked(postTemplatedJournal).mockRejectedValueOnce(new Error('rollback'));
  else jest.mocked(postTemplatedJournal).mockResolvedValue(mode === 'missing chart' ? null : 'journal');
  const run = activateSubscriptionFromSTK(
    db,
    { group_id: 'group', product: 'kitabu_yetu', plan_type: 'starter' } as Parameters<
      typeof activateSubscriptionFromSTK
    >[1],
    { receipt: 'receipt', amount: 150, rawBody: '', phone: '' },
  );
  if (mode === 'journal failure') await expect(run).rejects.toThrow('rollback');
  else await run;
  expect(postTemplatedJournal).toHaveBeenCalledTimes(
    ['direct', 'missing chart', 'journal failure'].includes(mode) ? 1 : 0,
  );
  expect(markSpineAllocated).toHaveBeenCalledTimes(mode === 'direct' ? 1 : 0);
  if (mode === 'direct')
    expect(postTemplatedJournal).toHaveBeenCalledWith(
      db,
      'group',
      null,
      'subscription_payment',
      expect.any(String),
      { amount: 150 },
      { reference: 'receipt', isTest: false },
    );
});
