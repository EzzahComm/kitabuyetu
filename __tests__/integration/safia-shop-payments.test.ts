import { shopOwner } from '@/lib/enterprise-shop';
import { shopAmount } from '@/lib/shop-payment';
import { shopCheckout, recordShopCallback, verifyShopPayment } from '@/lib/services/shop-payments';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';

jest.mock('@/lib/services/daraja.service', () => ({
  initiateStkPush: jest.fn(async () => ({
    merchantRequestId: 'merchant',
    checkoutRequestId: 'checkout',
    responseCode: '0',
  })),
  queryStkStatus: jest.fn(async () => ({
    merchantRequestId: 'merchant',
    checkoutRequestId: 'checkout',
    responseCode: '0',
    resultCode: '0',
  })),
}));
import { initiateStkPush, queryStkStatus } from '@/lib/services/daraja.service';

const original = process.env;
const phone = '+254700000000';
const lines = [{ name: 'School shirt', price: '625.50', quantity: 2, id: 'shirt' }];
beforeEach(async () => {
  await resetDatabase();
  jest.clearAllMocks();
  process.env = {
    ...original,
    VERCEL_ENV: 'production',
    MPESA_ENV: 'production',
    MPESA_CALLBACK_TOKEN: 'fixture',
    MPESA_SHORTCODE: 'fixture',
    MPESA_CALLBACK_BASE_URL: 'https://example.test',
    MPESA_CONSUMER_KEY: 'fixture',
    MPESA_CONSUMER_SECRET: 'fixture',
    MPESA_PASSKEY: 'fixture',
    SAFIA_SHOP_MPESA_ENABLED: 'true',
  };
  await rawQuery("insert into organizations(id,name,type,is_active) values($1,'Fixture shop','other',true)", [
    shopOwner,
  ]);
});
afterEach(async () => {
  process.env = original;
  await resetDatabase();
});
async function request() {
  const [order] = await rawQuery<{ id: string; payment_key: string }>(
    "insert into enterprise_shop_orders(organization_id,request_id,contact,notes,channel,items) values($1,gen_random_uuid(),$2,'','direct',$3) returning id,payment_key",
    [shopOwner, phone, JSON.stringify(lines)],
  );
  const key = order.payment_key;
  expect(await shopCheckout(key, phone, true)).toBeNull();
  await rawQuery("update enterprise_shop_orders set status='confirmed' where id=$1", [order.id]);
  expect(await shopCheckout(key, '0700000001', true)).toBeNull();
  expect((await shopCheckout(key, phone, false))?.amount).toBe(1251);
  expect(initiateStkPush).not.toHaveBeenCalled();
  await Promise.all([shopCheckout(key, phone, true), shopCheckout(key, phone, true)]);
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  const [{ id }] = await rawQuery<{ id: string }>('select id from enterprise_shop_payments where order_id=$1', [
    order.id,
  ]);
  return { key, id };
}
function callback(amount = 1251, code = 0) {
  return {
    MerchantRequestID: 'merchant',
    CheckoutRequestID: 'checkout',
    ResultCode: code,
    ResultDesc: 'test',
    CallbackMetadata: {
      Item: [
        { Name: 'Amount', Value: amount },
        { Name: 'MpesaReceiptNumber', Value: 'TEST123456' },
        { Name: 'PhoneNumber', Value: 254700000000 },
      ],
    },
  };
}
it('does not round fractional totals, blocks duplicate prompts and posts a single balanced receivable after verification', async () => {
  expect(shopAmount([{ ...lines[0], quantity: 1 }])).toBeNull();
  const { id, key } = await request();
  jest.mocked(queryStkStatus).mockRejectedValueOnce(new Error('pending'));
  await recordShopCallback(id, callback());
  expect((await shopCheckout(key, phone, false))?.state).toBe('pending');
  await verifyShopPayment(id);
  await recordShopCallback(id, callback());
  expect((await shopCheckout(key, phone, true))?.state).toBe('paid');
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  expect(
    await rawQuery('select reference from organization_journal_entries where organization_id=$1', [shopOwner]),
  ).toEqual([{ reference: 'STK-TEST123456' }]);
  expect(
    await rawQuery(
      "select account_code,balance::integer from organization_accounts where organization_id=$1 and account_code in ('1105','4105') order by account_code",
      [shopOwner],
    ),
  ).toEqual([
    { account_code: '1105', balance: 1251 },
    { account_code: '4105', balance: -1251 },
  ]);
});
it('quarantines amount mismatches and blocks new attempts', async () => {
  const { id, key } = await request();
  await recordShopCallback(id, callback(1));
  expect((await shopCheckout(key, phone, true))?.state).toBe('review');
  expect(initiateStkPush).toHaveBeenCalledTimes(1);
  expect(
    await rawQuery('select id from organization_journal_entries where organization_id=$1', [shopOwner]),
  ).toHaveLength(0);
});
it('does not journal cancelled prompts', async () => {
  const { id, key } = await request();
  jest
    .mocked(queryStkStatus)
    .mockResolvedValueOnce({
      merchantRequestId: 'merchant',
      checkoutRequestId: 'checkout',
      responseCode: '0',
      responseDescription: 'test',
      resultCode: '1032',
      resultDesc: 'cancelled',
    });
  await recordShopCallback(id, callback(0, 1032));
  expect((await shopCheckout(key, phone, false))?.state).toBe('failed');
  expect(
    await rawQuery('select id from organization_journal_entries where organization_id=$1', [shopOwner]),
  ).toHaveLength(0);
});
