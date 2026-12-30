import { handleVendorPaymentResult } from '@/lib/services/settlement-callbacks.service';

const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({
  withAdminDb: (fn: (db: unknown) => unknown) => fn({ query: mockQuery }),
}));
jest.mock('@/lib/services/daraja.service', () => ({ assertSafaricomIp: jest.fn() }));
jest.mock('@/lib/queue/qstash', () => ({ notifyDisbursementCallback: jest.fn() }));
jest.mock('@/lib/services/posting-templates.service', () => ({}));

const result = {
  ResultCode: 2028,
  ResultDesc: 'The request is not permitted according to product assignment.',
  OriginatorConversationID: 'orig',
  ConversationID: 'conv',
  TransactionID: 'failed-reference',
  ResultParameters: { ResultParameter: { Key: 'CreditPartyName', Value: 'Test Vendor' } },
};

beforeEach(() => {
  mockQuery.mockReset();
});

it('records a single-parameter Pochi failure and releases only the matched reservation once', async () => {
  mockQuery
    .mockImplementation(async (sql: string) => ({
      rows: sql.includes('lock_group_cash_account') ? [{ id: 'cash' }] : [],
    }))
    .mockResolvedValueOnce({ rows: [{ id: 'vendor', group_id: 'group', amount: '100.00', channel: 'b2c' }] });
  for (let i = 0; i < 2; i++) await handleVendorPaymentResult({ Result: result }, '196.201.214.200', 'b2c');
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), ['orig', 'conv']);
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("status = 'failed'"), ['vendor', result.ResultDesc]);
  expect(mockQuery).toHaveBeenCalledWith(
    expect.stringContaining('failed_payment_logs'),
    expect.arrayContaining(['2028']),
  );
  expect(
    mockQuery.mock.calls.filter(([sql]) => sql.includes('adjust_account_reserved_amount')).map(([, args]) => args),
  ).toEqual([['cash', '-100.00']]);
  expect(mockQuery).not.toHaveBeenCalledWith(expect.stringContaining('group_payment_receipts'), expect.anything());
});

it('does not settle a success without an amount', async () => {
  await handleVendorPaymentResult({ Result: { ...result, ResultCode: 0 } }, '196.201.214.200', 'b2c');
  expect(mockQuery).not.toHaveBeenCalled();
});

it('ignores malformed singleton parameters on a failure', async () => {
  const Result = { ...result, ResultParameters: { ResultParameter: { Key: 'CreditPartyName' } } };
  await handleVendorPaymentResult({ Result }, '196.201.214.200', 'b2c');
  expect(mockQuery).not.toHaveBeenCalled();
});
