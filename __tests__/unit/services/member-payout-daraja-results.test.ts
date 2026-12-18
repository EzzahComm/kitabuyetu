import { readFloat, readPayment, readStatus, resultSchema } from '@/lib/services/member-payout-daraja-results';

function parsed(params: Record<string, unknown>, code = 0) {
  return resultSchema.parse({
    Result: {
      OriginatorConversationID: 'orig',
      ConversationID: 'conv',
      ResultCode: code,
      ResultParameters: { ResultParameter: Object.entries(params).map(([Key, Value]) => ({ Key, Value })) },
    },
  }).Result;
}

const payout = { amount: '450.00', shortcode: '700001', phone: '254712345678' };

it('isolates KES utility funds from the working account and the charges account', () => {
  expect(
    readFloat(
      parsed({
        AccountBalance: 'Working Account|KES|50000|0|0&Utility Account|KES|1,201.00|0|0&Charges Paid Account|KES|8|0|0',
      }),
    ),
  ).toEqual({ utility: 1201, charges: 8 });
  expect(readFloat(parsed({ UtilityAccountAvailableFunds: '100.20' }))).toEqual({ utility: 100.2, charges: null });
  expect(readFloat(parsed({ AccountBalance: 'Utility Account|KES|600|100|0|0' }))).toEqual({
    utility: 100,
    charges: null,
  });
});

it.each([
  'Working Account|KES|999|0|0',
  'Utility Account|USD|999|0|0',
  'Utility Account|KES|1e5|0|0',
  'Utility Account|KES|999|0|0&Charges Paid Account|KES|bad|0|0',
])('ignores unusable balances from %s', (AccountBalance) => {
  expect(readFloat(parsed({ AccountBalance }))).toBeNull();
});

it('requires matching B2C amount, receipt, and any supplied recipient', () => {
  const result = parsed({
    TransactionReceipt: 'B2C00001',
    TransactionAmount: '450',
    ReceiverPartyPublicName: '254711111111 - Other',
  });
  expect(readPayment(result, payout)?.matches).toBe(false);
  expect(readPayment({ ...result, TransactionID: 'B2COTHER' }, payout)).toBeNull();
});

it('ignores query-level success when the transaction or parties do not match', () => {
  const data = {
    ReceiptNo: 'B2C00001',
    TransactionStatus: 'Completed',
    Amount: 450,
    DebitPartyName: '700001 - Sender',
    CreditPartyName: '254712345678 - Member',
  };
  const status = (overrides: Record<string, unknown>, code = 0) =>
    readStatus(parsed({ ...data, ...overrides }, code), payout, 'B2C00001');
  expect(status({})).toBe('paid');
  expect(status({ TransactionStatus: 'Failed' })).toBe('failed');
  expect(status({ TransactionStatus: 'Pending' })).toBeNull();
  expect(status({ DebitPartyName: '700009 - Other' })).toBeNull();
  expect(status({ ReceiptNo: 'B2C99999' })).toBeNull();
  expect(status({ Amount: 449 })).toBeNull();
  expect(status({}, 1)).toBeNull();
});
