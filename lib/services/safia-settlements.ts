import { withAdminDb } from '@/lib/db';
import { shopOwner } from '@/lib/enterprise-shop';
import { ConflictError } from '@/lib/utils/errors';
import { initiateB2C, initiateB2B } from './daraja.service';
import { postOrgSystemJournal } from './organization-accounting.service';
import { z } from 'zod';

export const decision = z.strictObject({
  action: z.enum(['request', 'approve', 'reject', 'post']),
  id: z.uuid(),
  destination: z.string().max(60).optional(),
});
function config() {
  const e = process.env;
  const destination = e.SAFIA_VERIFIED_PAYOUT?.trim() || '';
  const valid = /^(mobile:254[17]\d{8}|till:\d{5,8}|paybill:\d{5,8}:[a-zA-Z0-9-]{1,20})$/.test(destination);
  const enabled = !!(
    valid &&
    e.SAFIA_PAYOUTS_ENABLED === 'true' &&
    e.VERCEL_ENV === 'production' &&
    e.MPESA_ENV === 'production' &&
    e.MPESA_CALLBACK_TOKEN?.trim() &&
    e.MPESA_SHORTCODE &&
    (e.MPESA_B2C_SECURITY_CREDENTIAL || e.MPESA_B2C_INITIATOR_PASSWORD) &&
    e.MPESA_CONSUMER_KEY &&
    e.MPESA_CONSUMER_SECRET &&
    e.MPESA_CALLBACK_BASE_URL?.startsWith('https://')
  );
  return { destination: valid ? destination : null, enabled };
}
export async function settlementList(user: string) {
  return withAdminDb(async (db) => ({
    ...config(),
    rows: (
      await db.query(
        `
select p.id payment,p.reference,p.receipt,p.amount,p.paid_at,s.id,s.state,s.destination,s.payout_receipt,s.journal_id,s.maker=$2::uuid own,s.created_at,s.decided_at,s.request_id
from enterprise_shop_payments p left join safia_settlements s on s.payment_id=p.id and s.state<>'rejected'
where p.organization_id=$1 and p.state='paid' and p.settled_at is null order by p.paid_at`,
        [shopOwner, user],
      )
    ).rows,
    history: (
      await db.query(
        `select p.reference,p.amount,s.state,s.maker,s.checker,s.decided_at,s.payout_receipt,s.journal_id from safia_settlements s join enterprise_shop_payments p on p.id=s.payment_id where p.organization_id=$1 and s.state in ('settled','rejected') order by s.decided_at desc limit 50`,
        [shopOwner],
      )
    ).rows,
  }));
}
function stop(): never {
  throw new ConflictError('Check the payment, recipient and approval status. A different administrator must approve.');
}
export async function decideSettlement(user: string, input: z.infer<typeof decision>) {
  const { destination, enabled } = config();
  const { id, action } = input;
  if (action === 'post') return postSettlement(id);
  if (action === 'request') {
    if (!destination || destination !== input.destination) stop();
    return withAdminDb(async (db) => {
      const result = await db.query(
        `insert into safia_settlements(payment_id,amount,maker,destination)
select id,amount,$3,$4 from enterprise_shop_payments where id=$1 and organization_id=$2 and state='paid' and settled_at is null for update on conflict do nothing returning id`,
        [id, shopOwner, user, destination],
      );
      if (!result.rows.length) stop();
    });
  }
  const payout = await withAdminDb(async (db) => {
    const row = (
      await db.query<{ amount: number; destination: string; maker: string }>(
        `select s.amount,s.destination,s.maker from safia_settlements s join enterprise_shop_payments p on p.id=s.payment_id where s.id=$1 and s.state='requested' and p.organization_id=$2 and p.state='paid' and p.settled_at is null and p.amount=s.amount for update of s,p`,
        [id, shopOwner],
      )
    ).rows[0];
    if (!row || row.maker === user.toLowerCase()) stop();
    if (action === 'approve' && (!enabled || row.destination !== destination || destination !== input.destination))
      stop();
    await db.query('update safia_settlements set checker=$2,decided_at=now(),state=$3 where id=$1', [
      id,
      user,
      action === 'approve' ? 'sending' : 'rejected',
    ]);
    return row;
  });
  if (action === 'reject') return;
  // Reservation commits before the single network attempt. Never release on uncertain delivery.
  const [kind, target, account] = payout.destination.split(':');
  const common = {
    amount: payout.amount,
    remarks: 'Safia shop settlement',
    safiaSettlement: id,
    recordRequestId: async (request: string) => {
      await withAdminDb(async (db) => {
        const saved = await db.query(
          "update safia_settlements set request_id=$2 where id=$1 and state='sending' and request_id is null returning id",
          [id, request],
        );
        if (!saved.rows.length) stop();
      });
    },
  };
  try {
    const reply =
      kind === 'mobile'
        ? await initiateB2C({ ...common, phone: target, commandId: 'BusinessPayment' })
        : await initiateB2B({
            ...common,
            receiverShortcode: target,
            receiverIdentifier: account ? '4' : '2',
            commandId: account ? 'BusinessPayBill' : 'BusinessBuyGoods',
            accountReference: account || 'Safia',
          });
    if (reply.responseCode !== '0' || !reply.conversationId || reply.originatorConversationId !== reply.originatorId)
      throw Error('Unconfirmed');
    await withAdminDb((db) =>
      db.query(
        "update safia_settlements set conversation=$2 where id=$1 and state='sending' and conversation is null",
        [id, reply.conversationId],
      ),
    );
  } catch {
    await withAdminDb((db) =>
      db.query("update safia_settlements set state='review' where id=$1 and state='sending'", [id]),
    );
  }
}
const resultSchema = z.object({
  Result: z.object({
    OriginatorConversationID: z.string().min(1),
    ConversationID: z.string().min(1),
    ResultCode: z.union([z.number(), z.string()]),
    TransactionID: z.string().optional(),
    ResultParameters: z
      .object({ ResultParameter: z.array(z.object({ Key: z.string(), Value: z.unknown() })) })
      .optional(),
  }),
});
export async function settlementResult(id: string, channel: string, type: string, body: unknown) {
  if (
    process.env.VERCEL_ENV !== 'production' ||
    process.env.MPESA_ENV !== 'production' ||
    !process.env.MPESA_CALLBACK_TOKEN?.trim()
  )
    return;
  const parsed = resultSchema.safeParse(body);
  if (!z.uuid().safeParse(id).success || !parsed.success) return;
  const r = parsed.data.Result;
  const post = await withAdminDb(async (db) => {
    const s = (
      await db.query<{ amount: number; destination: string; state: string; conversation: string }>(
        `select * from safia_settlements where id=$1 and request_id=$2 for update`,
        [id, r.OriginatorConversationID],
      )
    ).rows[0];
    if (!s || !['sending', 'review', 'confirmed'].includes(s.state)) return false;
    if (s.state === 'confirmed') return true;
    const [kind, target] = s.destination.split(':');
    const params = r.ResultParameters?.ResultParameter ?? [];
    const value = (key: string) => params.find((p) => p.Key === key)?.Value;
    const receiver = String(value('ReceiverPartyPublicName') ?? value('CreditPartyName') ?? '')
      .split(/\s*[-–]\s*/)[0]
      .trim()
      .replace(/^\+/, '');
    if (
      type !== 'result' ||
      channel !== (kind === 'mobile' ? 'b2c' : 'b2b') ||
      String(r.ResultCode) !== '0' ||
      !r.TransactionID ||
      !/^[A-Z0-9]{10}$/.test(r.TransactionID) ||
      Number(value('TransactionAmount') ?? value('Amount')) !== s.amount ||
      receiver !== target ||
      (s.conversation && s.conversation !== r.ConversationID)
    ) {
      await db.query("update safia_settlements set state='review' where id=$1", [id]);
      return false;
    }
    await db.query(
      "update safia_settlements set state='confirmed',conversation=$2,payout_receipt=$3,confirmed_at=now() where id=$1",
      [id, r.ConversationID, r.TransactionID],
    );
    return true;
  });
  if (post) await postSettlement(id);
}
async function postSettlement(id: string) {
  await withAdminDb(async (db) => {
    const row = (
      await db.query<{ amount: number; payment_id: string; payout_receipt: string; confirmed_at: Date }>(
        `select s.* from safia_settlements s join enterprise_shop_payments p on p.id=s.payment_id where s.id=$1 and s.state='confirmed' and p.organization_id=$2 and p.amount=s.amount and p.state='paid' and p.settled_at is null for update of s,p`,
        [id, shopOwner],
      )
    ).rows[0];
    if (!row) return;
    await db.query(
      `insert into organization_accounts(organization_id,account_code,name,type,is_system) values ($1,'1106','Safia M-Pesa settlements','asset',true) on conflict(organization_id,account_code) do nothing`,
      [shopOwner],
    );
    const accounts = await db.query(
      `select account_code from organization_accounts where organization_id=$1 and is_active and is_system and type='asset' and ((account_code='1106' and name='Safia M-Pesa settlements') or (account_code='1105' and name='Due from Kitabu Yetu - shop collections')) for share`,
      [shopOwner],
    );
    if (accounts.rows.length !== 2) stop();
    const journal = await postOrgSystemJournal(
      db,
      shopOwner,
      null,
      'Safia shop settlement ' + id,
      [
        { accountCode: '1106', debit: row.amount },
        { accountCode: '1105', credit: row.amount },
      ],
      {
        reference: 'PAY-' + row.payout_receipt,
        entryDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(row.confirmed_at),
      },
    );
    if (!journal) stop();
    await db.query('update enterprise_shop_payments set settled_at=$2,settlement_reference=$3 where id=$1', [
      row.payment_id,
      row.confirmed_at,
      row.payout_receipt,
    ]);
    await db.query("update safia_settlements set state='settled',journal_id=$2 where id=$1", [id, journal]);
  });
}
