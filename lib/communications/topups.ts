import type { PoolClient } from 'pg';
import { z } from 'zod/v3';
import { withAdminDb, type TenantContext } from '@/lib/db';
import { env } from '@/lib/env';
import { safeNormalizePhone } from '@/lib/utils/phone';
import { ConflictError, ValidationError } from '@/lib/utils/errors';
import { initiateStkPush, queryStkStatus } from '@/lib/services/daraja.service';
import type { StkCallbackBody, StkCallbackResult } from '@/lib/services/mpesa-stk.service';
import { controls, requireEnabled, singleUsePilot } from './controls';
import { audit, wallet, productAvailable } from './wallet';

// Recover only provider identity collisions. Keep the attempt for review and
// let other failures abort the transaction so the callback can be replayed.
async function bindIdentity(
  db: PoolClient,
  id: string,
  keys: { receipt: string } | { checkout?: string; merchant?: string },
  update: () => Promise<unknown>,
) {
  await db.query('savepoint bind_identity');
  try {
    await update();
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    const duplicate =
      code === '23505' &&
      ['topups_receipt_key', 'topups_checkout_id_key', 'topups_merchant_id_key'].includes(constraint ?? '');
    if (code !== 'KY231' && !duplicate) throw error;
    await db.query('rollback to savepoint bind_identity');
    await db.query(
      "update communications.topups set state='reconciliation_required',updated_at=now() where id=$1 and state not in ('credited','reversed','closed_uncredited')",
      [id],
    );
    const kind = 'receipt' in keys ? 'receipt' : constraint === 'topups_merchant_id_key' ? 'merchant' : 'checkout';
    const key = 'receipt' in keys ? keys.receipt : kind === 'merchant' ? keys.merchant : keys.checkout;
    await db.query(
      'insert into communications.mpesa_conflicts(topup_id,kind,provider_key) values($1,$2,$3) on conflict(topup_id) do nothing',
      [id, kind, key],
    );
    await db.query('release savepoint bind_identity');
    return false;
  }
  await db.query('release savepoint bind_identity');
  return true;
}

export async function startTopup(ctx: TenantContext, input: unknown) {
  const flags = controls(ctx.groupId || ctx.organizationId!, ctx.groupId ? 'group' : 'organization');
  requireEnabled(flags.topups);
  const p = z
    .object({
      phone: z.string().regex(/^\+?[0-9 ]{9,18}$/),
      kes: z.number().int().min(flags.min).max(flags.max),
      requestId: z.string().uuid(),
    })
    .strict()
    .parse(input);
  const phone = safeNormalizePhone(p.phone);
  if (!phone) throw new ValidationError('Enter a valid Kenyan mobile number.');
  const attempt = await withAdminDb(async (db) => {
    const w = await wallet(db, ctx, 'topup', true);
    requireEnabled(await productAvailable(db, ctx));
    if (!['pending_activation', 'active'].includes(w.status)) throw new ConflictError('Wallet cannot be funded.');
    await db.query('select pg_advisory_xact_lock(hashtextextended($1, 1))', [phone]);
    // Fail before requesting money if the shared ownership migration is missing.
    await db.query('select 1 from communications.mpesa_claims limit 0');
    const cents = String(BigInt(p.kes) * 100n);
    const {
      rows: [existing],
    } = await db.query(`select * from communications.topups where wallet_id=$1 and request_id=$2`, [w.id, p.requestId]);
    if (existing) {
      if (existing.actor !== ctx.userId || existing.phone !== phone || existing.cents !== cents)
        throw new ConflictError('Top-up reference already used.');
      return { id: existing.id, state: existing.state, duplicate: true };
    }
    // The wallet lock serializes different request keys. Even a timed out
    // prompt consumes the pilot slot until a human reviews the outcome.
    if (singleUsePilot()) {
      requireEnabled(!!ctx.groupId && p.kes === 100 && !!process.env.COMMUNICATION_PILOT_PAYER_ID);
      const payer = await db.query(
        `select m.phone from members m join group_members gm on gm.member_id=m.id
         where gm.group_id=$1 and m.id=$2 and m.is_active and gm.is_active and gm.status='active' for share of gm,m`,
        [ctx.groupId, process.env.COMMUNICATION_PILOT_PAYER_ID],
      );
      requireEnabled(!!payer.rows[0] && safeNormalizePhone(payer.rows[0].phone) === phone);
      if ((await db.query('select 1 from communications.topups where wallet_id=$1 limit 1', [w.id])).rowCount)
        throw new ConflictError('The pilot payment has already been requested.');
    }
    const {
      rows: [row],
    } = await db.query(
      `insert into communications.topups(wallet_id,actor,request_id,cents,phone,environment)
 select $1,$2,$3,$4,$5,$6 where (select count(*) from communications.topups where (phone=$5 or actor=$2) and created_at>now()-interval '10 minutes')<3 on conflict do nothing returning id,state`,
      [w.id, ctx.userId, p.requestId, cents, phone, env.MPESA_ENV],
    );
    if (!row) throw new ConflictError('Check the pending payment before requesting another prompt.');
    return { id: row.id, state: row.state, duplicate: false };
  });
  if (attempt.duplicate) return attempt;
  const response = await initiateStkPush({
    phone,
    amount: p.kes,
    accountReference: 'KY' + attempt.id.slice(0, 8),
    description: 'KY Credits',
    communicationAttempt: attempt.id,
  }).catch(() => null);
  const accepted = response?.responseCode === '0' && response.checkoutRequestId && response.merchantRequestId;
  const state = accepted ? 'pending' : 'reconciliation_required';
  const bound = await withAdminDb((db) =>
    bindIdentity(db, attempt.id, { checkout: response?.checkoutRequestId, merchant: response?.merchantRequestId }, () =>
      db.query(
        `update communications.topups set checkout_id=$2,merchant_id=$3,state=$4,updated_at=now() where id=$1 and state='initiated'`,
        [attempt.id, response?.checkoutRequestId, response?.merchantRequestId, state],
      ),
    ),
  );
  return { id: attempt.id, state: bound ? state : 'reconciliation_required' };
}

type Callback = StkCallbackBody['Body']['stkCallback'];
const noCredit: StkCallbackResult = { success: false, mpesaReceiptNumber: null, paymentId: null, amount: null };
function verifiedMetadata(cb: Callback, attempt: { phone: string; cents: string }) {
  const field = (key: string) => {
    const items = cb.CallbackMetadata?.Item.filter((i) => i.Name === key) ?? [];
    return items.length === 1 ? items[0].Value : undefined;
  };
  const receipt = field('MpesaReceiptNumber');
  const amount = String(field('Amount'));
  if (
    typeof receipt !== 'string' ||
    !/^[A-Z0-9]{8,20}$/.test(receipt) ||
    !/^\d{1,6}(?:\.0{1,2})?$/.test(amount) ||
    BigInt(amount.split('.')[0]) * 100n !== BigInt(attempt.cents) ||
    safeNormalizePhone(String(field('PhoneNumber'))) !== attempt.phone
  )
    return null;
  return { receipt, amount };
}
export async function fulfillTopup(id: string, cb: Callback): Promise<StkCallbackResult> {
  const row = await withAdminDb(
    async (db) => (await db.query('select * from communications.topups where id=$1', [id])).rows[0],
  );
  if (row?.state === 'closed_uncredited') {
    if (cb.ResultCode !== 0) return noCredit;
    const metadata = verifiedMetadata(cb, row);
    if (
      row.checkout_id === cb.CheckoutRequestID &&
      row.merchant_id === cb.MerchantRequestID &&
      row.environment === env.MPESA_ENV &&
      metadata
    ) {
      const replay = await withAdminDb((db) =>
        db.query(
          "select 1 from communications.mpesa_conflicts where topup_id=$1 and kind='receipt' and provider_key=$2",
          [id, metadata.receipt],
        ),
      );
      if (replay.rowCount) return noCredit;
    }
    // The durable callback worker retains contradictory evidence for finance.
    throw new ConflictError('New payment evidence after closure. Escalate to finance.');
  }
  if (
    !row ||
    !row.checkout_id ||
    row.checkout_id !== cb.CheckoutRequestID ||
    row.merchant_id !== cb.MerchantRequestID ||
    row.environment !== env.MPESA_ENV
  )
    throw new ConflictError('Unmatched communication payment. Retry reconciliation.');
  if (['credited', 'reversed'].includes(row.state)) return noCredit;
  const status = await queryStkStatus(row.checkout_id);
  if (
    status.checkoutRequestId !== row.checkout_id ||
    status.merchantRequestId !== row.merchant_id ||
    String(status.responseCode) !== '0' ||
    String(status.resultCode) !== String(cb.ResultCode)
  )
    throw new ConflictError('STK confirmation pending.');
  return withAdminDb(async (db) => {
    const {
      rows: [locked],
    } = await db.query('select * from communications.topups where id=$1 for update', [id]);
    if (locked.state === 'closed_uncredited')
      throw new ConflictError('Payment closed during verification. Retry reconciliation.');
    if (['credited', 'reversed'].includes(locked.state)) return noCredit;
    if ((await db.query('select 1 from communications.mpesa_conflicts where topup_id=$1', [id])).rowCount)
      return noCredit;
    const transition = async (state: string) => {
      await db.query('update communications.topups set state=$2,updated_at=now() where id=$1', [id, state]);
      return noCredit;
    };
    if (cb.ResultCode !== 0)
      return transition(cb.ResultCode === 1032 ? 'cancelled' : cb.ResultCode === 1037 ? 'expired' : 'failed');
    const metadata = verifiedMetadata(cb, locked);
    if (!metadata) return transition('reconciliation_required');
    const { receipt, amount } = metadata;
    const bound = await bindIdentity(db, id, { receipt }, () =>
      db.query("update communications.topups set state='credited',receipt=$2,updated_at=now() where id=$1", [
        id,
        receipt,
      ]),
    );
    if (!bound) return noCredit;
    const claims = await db.query(
      `select kind from communications.mpesa_claims where topup_id=$1 and
        ((kind='checkout' and provider_key=$2) or (kind='receipt' and provider_key=$3))`,
      [id, locked.checkout_id, receipt],
    );
    if (claims.rowCount !== 2) throw new ConflictError('Missing payment ownership. Retry reconciliation.');
    await db.query(
      `insert into communications.ledger(wallet_id,kind,amount,topup_id,actor) values ($1,'credit',$2,$3,$4)`,
      [locked.wallet_id, locked.cents, id, locked.actor],
    );
    return { success: true, mpesaReceiptNumber: receipt, amount: Number(amount), paymentId: null };
  });
}

// A missing callback can establish status, never the receipt needed to mint credit.
export async function reconcileTopup(actor: string, input: unknown) {
  const { id } = z.object({ id: z.string().uuid() }).strict().parse(input);
  const attempt = await withAdminDb(async (db) => {
    const {
      rows: [a],
    } = await db.query(
      `select t.checkout_id,t.merchant_id,c.body
 from communications.topups t left join lateral (
 select body from mpesa_callbacks where callback_type='stk_push' and body->>'communicationAttempt'=t.id::text
 and body#>>'{Body,stkCallback,CheckoutRequestID}'=t.checkout_id and body#>>'{Body,stkCallback,MerchantRequestID}'=t.merchant_id
 order by created_at desc limit 1)c on true
 where t.id=$1 and t.state in ('pending','reconciliation_required') and t.environment=$2`,
      [id, env.MPESA_ENV],
    );
    if ((await db.query('select 1 from communications.mpesa_conflicts where topup_id=$1', [id])).rowCount)
      throw new ConflictError('Conflicting M-Pesa identifiers. Escalate to finance.');
    if (!a?.checkout_id) throw new ConflictError('No matching checkout. Escalate to provider support.');
    await audit(db, actor, 'reconcile_payment', id);
    return a;
  });
  if (attempt.body) {
    const result = await fulfillTopup(id, attempt.body.Body.stkCallback);
    return { credited: result.success };
  }
  const status = await queryStkStatus(attempt.checkout_id);
  if (
    status.checkoutRequestId !== attempt.checkout_id ||
    status.merchantRequestId !== attempt.merchant_id ||
    String(status.responseCode) !== '0'
  )
    throw new ConflictError('Provider result not confirmed.');
  const state =
    String(status.resultCode) === '1032'
      ? 'cancelled'
      : String(status.resultCode) === '1037'
        ? 'expired'
        : 'reconciliation_required';
  await withAdminDb((db) =>
    db.query(
      `update communications.topups set state=$2,updated_at=now() where id=$1 and state in ('pending','reconciliation_required')`,
      [id, state],
    ),
  );
  return { credited: false, state };
}
