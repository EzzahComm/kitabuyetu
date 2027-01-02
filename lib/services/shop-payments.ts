import { randomBytes } from 'node:crypto';
import { withAdminDb } from '@/lib/db';
import { shopOwner, type Order } from '@/lib/enterprise-shop';
import { shopAmount, shopPaymentsEnabled } from '@/lib/shop-payment';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { initiateStkPush, queryStkStatus } from './daraja.service';
import { postOrgSystemJournal } from './organization-accounting.service';
import type { StkCallbackBody } from './mpesa-stk.service';

type Attempt = {
  id: string;
  order_id: string;
  amount: number;
  state: string;
  checkout_id: string | null;
  merchant_id: string | null;
  receipt: string | null;
  c2b_receipt: string | null;
  paybill: string;
  callback_code: number | null;
  created_at: Date;
};
type Callback = StkCallbackBody['Body']['stkCallback'];
const ready = () =>
  process.env.VERCEL_ENV === 'production' &&
  process.env.MPESA_ENV === 'production' &&
  !!process.env.MPESA_CALLBACK_TOKEN;
const review = "update enterprise_shop_payments set state='review' where id=$1 and state='pending'";

// Commit the reservation before contacting Daraja. Never retry a potentially delivered prompt.
export async function shopCheckout(key: string, phone: string, start: boolean) {
  const payer = safeNormalizePhone(phone);
  if (!payer) return null;
  const reservation = await withAdminDb(async (db) => {
    const order = (
      await db.query<Order>(
        'select id,status,items,contact from enterprise_shop_orders where organization_id=$1 and payment_key=$2 for update',
        [shopOwner, key],
      )
    ).rows[0];
    if (!order || safeNormalizePhone(order.contact) !== payer || !['confirmed', 'fulfilled'].includes(order.status))
      return null;
    const amount = shopAmount(order.items);
    if (!amount) return null;
    const previous = (
      await db.query<Attempt>(
        'select * from enterprise_shop_payments where organization_id=$1 and order_id=$2 order by created_at desc limit 1',
        [shopOwner, order.id],
      )
    ).rows[0];
    const state = previous?.state ?? 'unpaid';
    if (order.status === 'fulfilled' && state !== 'paid') return null;
    const summary = { state, amount, order: order.id.slice(0, 8) };
    if (!start || order.status !== 'confirmed' || !['unpaid', 'failed'].includes(state)) return { summary };
    if (!shopPaymentsEnabled()) return null;
    await db.query("select pg_advisory_xact_lock(hashtext('safia-stk'),hashtext($1))", [payer]);
    const frequency = await db.query(
      "select count(*) as n,max(p.created_at)>now()-interval '90 seconds' as recent from enterprise_shop_payments p join enterprise_shop_orders o on o.organization_id=p.organization_id and o.id=p.order_id where p.organization_id=$1 and o.contact=$2 and p.created_at>now()-interval '1 hour'",
      [shopOwner, order.contact],
    );
    if (frequency.rows[0].recent || Number(frequency.rows[0].n) >= 3)
      return { summary: { ...summary, state: 'limited' } };
    const reference = 'SF' + randomBytes(5).toString('hex').toUpperCase();
    const insert = await db.query(
      'insert into enterprise_shop_payments(organization_id,order_id,amount,reference,paybill) values($1,$2,$3,$4,$5) returning id',
      [shopOwner, order.id, amount, reference, process.env.MPESA_SHORTCODE],
    );
    return { summary: { ...summary, state: 'pending' }, id: insert.rows[0].id as string, reference };
  });
  if (!reservation) return null;
  if (!reservation.id) return reservation.summary;
  const { id, summary, reference } = reservation;
  let result;
  try {
    result = await initiateStkPush({
      shopAttempt: id,
      phone: payer,
      amount: summary.amount,
      accountReference: reference,
      description: 'Safia shop order',
    });
  } catch {
    await withAdminDb((db) => db.query(review, [id]));
    return { ...summary, state: 'review' };
  }
  if (String(result.responseCode) !== '0' || !result.checkoutRequestId || !result.merchantRequestId) {
    await withAdminDb((db) => db.query(review, [id]));
    return { ...summary, state: 'review' };
  }
  await withAdminDb((db) =>
    db.query("update enterprise_shop_payments set checkout_id=$2,merchant_id=$3 where id=$1 and state='pending'", [
      id,
      result.checkoutRequestId,
      result.merchantRequestId,
    ]),
  );
  return summary;
}

export async function recordShopCallback(id: string, cb: Callback) {
  if (!ready()) throw Error('Shop callback environment unavailable');
  const shouldCheck = await withAdminDb(async (db) => {
    const row = (
      await db.query<Attempt & { contact: string }>(
        'select p.*,o.contact from enterprise_shop_payments p join enterprise_shop_orders o on p.organization_id=o.organization_id and p.order_id=o.id where p.id=$1 and p.organization_id=$2 for update of p',
        [id, shopOwner],
      )
    ).rows[0];
    if (!row) throw Error('Unknown shop payment');
    if (!row.checkout_id || !row.merchant_id) throw Error('Shop prompt is not yet bound');
    if (cb.CheckoutRequestID !== row.checkout_id || cb.MerchantRequestID !== row.merchant_id)
      throw Error('Shop request identifiers do not match');
    const fields = cb.CallbackMetadata?.Item ?? [];
    const get = (name: string) => fields.find((i) => i.Name === name)?.Value;
    const receipt = String(get('MpesaReceiptNumber') ?? '')
      .trim()
      .toUpperCase();
    const valid =
      Number.isInteger(cb.ResultCode) &&
      (cb.ResultCode !== 0 ||
        (/^[A-Z0-9]{10}$/.test(receipt) &&
          Number(get('Amount')) === row.amount &&
          safeNormalizePhone(String(get('PhoneNumber'))) === safeNormalizePhone(row.contact)));
    if (row.state === 'paid' || row.state === 'failed') {
      if (!valid || row.callback_code !== cb.ResultCode || (row.state === 'paid' && row.receipt !== receipt))
        throw Error('Conflicting shop callback');
      return false;
    }
    if (
      !valid ||
      (row.c2b_receipt && row.c2b_receipt !== receipt) ||
      row.paybill !== process.env.MPESA_SHORTCODE ||
      (row.callback_code !== null && row.callback_code !== cb.ResultCode) ||
      (row.receipt && receipt !== row.receipt)
    ) {
      await db.query(review, [id]);
      return false;
    }
    if (row.state !== 'pending') return false;
    await db.query('update enterprise_shop_payments set callback_code=$2,receipt=$3 where id=$1', [
      id,
      cb.ResultCode,
      cb.ResultCode === 0 ? receipt : null,
    ]);
    return true;
  });
  if (shouldCheck) await verifyShopPayment(id);
}

export async function verifyShopPayment(id: string) {
  if (!ready()) return;
  const attempt = await withAdminDb(
    async (db) =>
      (
        await db.query<Attempt>(
          "update enterprise_shop_payments set checked_at=now() where id=$1 and organization_id=$2 and state='pending' and checkout_id is not null and paybill=$3 returning *",
          [id, shopOwner, process.env.MPESA_SHORTCODE],
        )
      ).rows[0],
  );
  if (!attempt?.checkout_id) return;
  let response;
  try {
    response = await queryStkStatus(attempt.checkout_id);
  } catch {
    return;
  }
  const code = String(response.resultCode ?? '');
  if (!code || code === '4999' || String(response.responseCode) !== '0') return;
  await withAdminDb(async (db) => {
    // Use the same lock order as cancellation, fulfillment and checkout.
    const order = (
      await db.query<Order>(
        'select status,items from enterprise_shop_orders where organization_id=$1 and id=$2 for update',
        [shopOwner, attempt.order_id],
      )
    ).rows[0];
    const current = (
      await db.query<Attempt>(
        "select * from enterprise_shop_payments where id=$1 and organization_id=$2 and state='pending' for update",
        [id, shopOwner],
      )
    ).rows[0];
    if (!current) return;
    if (
      response.checkoutRequestId !== current.checkout_id ||
      response.merchantRequestId !== current.merchant_id ||
      order?.status !== 'confirmed' ||
      shopAmount(order.items) !== current.amount ||
      (current.callback_code !== null && String(current.callback_code) !== code)
    ) {
      await db.query(review, [id]);
      return;
    }
    if (code !== '0') {
      if (['1', '1032', '1037', '2001'].includes(code) && !current.receipt && !current.c2b_receipt) {
        await db.query("update enterprise_shop_payments set state='failed',callback_code=$2 where id=$1", [
          id,
          Number(code),
        ]);
      } else await db.query(review, [id]);
      return;
    }
    // Query alone supplies no receipt. Keep these visible for provider follow-up.
    if (!current.receipt || current.callback_code !== 0) return;
    const conflict = await db.query(
      'select 1 from payments where mpesa_receipt_number=$1 union all select 1 from enterprise_mpesa_receipts where receipt=$1 limit 1',
      [current.receipt],
    );
    if (conflict.rowCount) {
      await db.query(review, [id]);
      return;
    }
    await db.query(
      `insert into organization_accounts(organization_id,account_code,name,type,is_system) values
 ($1,'1105','Due from Kitabu Yetu - shop collections','asset',true),
 ($1,'4105','Shop sales','income',true) on conflict(organization_id,account_code) do nothing`,
      [shopOwner],
    );
    const accounts = await db.query(
      `select account_code from organization_accounts where organization_id=$1 and is_system and is_active and
 ((account_code='1105' and type='asset' and name='Due from Kitabu Yetu - shop collections') or
 (account_code='4105' and type='income' and name='Shop sales')) for share`,
      [shopOwner],
    );
    if (accounts.rowCount !== 2) throw Error('Review shop control accounts');
    const journal = await postOrgSystemJournal(
      db,
      shopOwner,
      null,
      'Safia shop order ' + current.order_id,
      [
        { accountCode: '1105', debit: current.amount },
        { accountCode: '4105', credit: current.amount },
      ],
      {
        reference: 'STK-' + current.receipt,
        entryDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(current.created_at),
      },
    );
    if (!journal) throw Error('Shop ledger posting failed');
    await db.query("update enterprise_shop_payments set state='paid',paid_at=now(),journal_id=$2 where id=$1", [
      id,
      journal,
    ]);
  });
}
export async function sweepShopPayments() {
  if (!ready()) return;
  const ids = await withAdminDb(async (db) => {
    await db.query(
      "update enterprise_shop_payments set state='review' where organization_id=$1 and state='pending' and created_at<now()-interval '24 hours'",
      [shopOwner],
    );
    return (
      await db.query<{ id: string }>(
        "select id from enterprise_shop_payments where organization_id=$1 and state='pending' and checkout_id is not null and created_at<now()-interval '2 minutes' order by checked_at nulls first,created_at limit 5",
        [shopOwner],
      )
    ).rows;
  });
  await Promise.allSettled(ids.map(({ id }) => verifyShopPayment(id)));
}
