import { z } from 'zod/v3';
import { safeNormalizePhone } from '@/lib/utils/phone';

export const idField = z.string().trim().min(1).max(100);
const receiptField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{5,50}$/)
  .transform((value) => value.toUpperCase());
export const resultSchema = z.object({
  Result: z
    .object({
      ResultCode: z.number().int(),
      OriginatorConversationID: idField,
      ConversationID: idField,
      TransactionID: z.string().optional(),
      ResultParameters: z
        .object({
          ResultParameter: z.array(z.object({ Key: z.string(), Value: z.unknown() })),
        })
        .optional(),
    })
    .refine((r) => {
      const keys = r.ResultParameters?.ResultParameter.map((v) => v.Key) ?? [];
      return new Set(keys).size === keys.length;
    }),
});
export type DarajaResult = z.infer<typeof resultSchema>['Result'];

function param(result: DarajaResult, key: string) {
  const found = result.ResultParameters?.ResultParameter.filter((item) => item.Key === key);
  return found?.length === 1 ? found[0].Value : undefined;
}

function money(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const str = String(value).trim();
  if (!/^(?:\d{1,13}|\d{1,3}(?:,\d{3}){1,4})(?:\.\d{1,2})?$/.test(str)) return null;
  const amount = Number(str.replaceAll(',', ''));
  return amount < 1e13 ? amount : null;
}

export function readFloat(result: DarajaResult) {
  if (result.ResultCode !== 0) return null;
  const packed = param(result, 'AccountBalance');
  let utility = money(param(result, 'UtilityAccountAvailableFunds'));
  let charges = money(param(result, 'ChargesPaidAccountAvailableFunds'));
  if (
    (param(result, 'UtilityAccountAvailableFunds') !== undefined && utility === null) ||
    (param(result, 'ChargesPaidAccountAvailableFunds') !== undefined && charges === null)
  )
    return null;
  if (typeof packed === 'string') {
    // Each entry is account | currency | available | uncleared | reserved.
    for (const record of packed.split('&')) {
      const fields = record.split('|').map((s) => s.trim());
      const [name, currency, available] = fields;
      if (name !== 'Utility Account' && name !== 'Charges Paid Account') continue;
      // Some records report both book and available balance before the two holds.
      const amount = money(fields.length === 6 ? fields[3] : available);
      if (fields.length !== 5 && fields.length !== 6) return null;
      if (currency !== 'KES' || amount === null) return null;
      if (name === 'Utility Account') {
        if (utility !== null && utility !== amount) return null;
        utility = amount;
      } else {
        if (charges !== null && charges !== amount) return null;
        charges = amount;
      }
    }
  }
  // Collection and working accounts are not spendable B2C funds.
  if (utility === null) return null;
  return { utility, charges };
}

function party(value: unknown) {
  return typeof value === 'string' ? value.split(/\s+-\s+/)[0].trim() : '';
}

export function readPayment(result: DarajaResult, row: { amount: string; phone: string }) {
  const receipt = receiptField.safeParse(param(result, 'TransactionReceipt') ?? result.TransactionID);
  if (!receipt.success || (result.TransactionID && result.TransactionID.toUpperCase() !== receipt.data)) return null;
  const receiver = param(result, 'ReceiverPartyPublicName');
  const matches =
    money(param(result, 'TransactionAmount')) === Number(row.amount) &&
    (receiver === undefined || safeNormalizePhone(party(receiver)) === safeNormalizePhone(row.phone));
  return { receipt: receipt.data, matches };
}

export function readStatus(
  result: DarajaResult,
  row: { amount: string; phone: string; shortcode: string },
  receipt: string,
) {
  if (
    result.ResultCode !== 0 ||
    param(result, 'ReceiptNo') !== receipt ||
    money(param(result, 'Amount')) !== Number(row.amount) ||
    party(param(result, 'DebitPartyName')) !== row.shortcode ||
    safeNormalizePhone(party(param(result, 'CreditPartyName'))) !== safeNormalizePhone(row.phone)
  )
    return null;
  const status = param(result, 'TransactionStatus');
  if (status === 'Completed') return 'paid';
  if (status === 'Failed') return 'failed';
  return null;
}

// A missing wallet must never become a zero balance. Use the same five/six
// column convention as readFloat, but require both GL wallets exactly once.
export function readGLCash(parameters: unknown): number {
  const invalid = (): never => {
    throw new Error('Invalid M-Pesa cash balance snapshot');
  };
  if (!Array.isArray(parameters)) return invalid();
  const wallets = new Map<string, number>();
  function add(name: string, value: unknown) {
    const amount = money(value);
    if (amount === null || wallets.has(name)) return invalid();
    wallets.set(name, amount);
  }
  let packed = false;
  for (const item of parameters) {
    if (item?.Key === 'WorkingAccountAvailableFunds') add('Working Account', item.Value);
    if (item?.Key === 'UtilityAccountAvailableFunds') add('Utility Account', item.Value);
    if (item?.Key !== 'AccountBalance') continue;
    if (packed || typeof item.Value !== 'string') return invalid();
    packed = true;
    for (const row of item.Value.split('&')) {
      const fields = row.split('|').map((field: string) => field.trim());
      const [name, currency] = fields;
      if (name !== 'Working Account' && name !== 'Utility Account') continue;
      if (currency !== 'KES' || ![5, 6].includes(fields.length)) return invalid();
      add(name, fields.length === 6 ? fields[3] : fields[2]);
    }
  }
  const working = wallets.get('Working Account');
  const utility = wallets.get('Utility Account');
  if (working === undefined || utility === undefined) return invalid();
  return working + utility;
}
