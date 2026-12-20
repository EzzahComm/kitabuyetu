import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { env } from '@/lib/env';
import { ConflictError } from '@/lib/utils/errors';

export type Binding = {
  group_id: string;
  business_id: string;
  sender_id: string;
  credential: string | null;
  use_shared: boolean;
  display_phone: string;
};
export function connectionKey() {
  const key = process.env.WHATSAPP_CONNECTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new ConflictError('WhatsApp credentials are unavailable.');
  return Buffer.from(key, 'hex');
}
function context(b: Pick<Binding, 'group_id' | 'business_id' | 'sender_id'>) {
  return Buffer.from(JSON.stringify([b.group_id, b.business_id, b.sender_id]));
}
export function seal(b: Parameters<typeof context>[0], token: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', connectionKey(), iv);
  cipher.setAAD(context(b));
  return Buffer.concat([iv, cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
export function unlock(b: Binding) {
  if (!b.credential) throw new ConflictError('Reconnect WhatsApp.');
  const bytes = Buffer.from(b.credential, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', connectionKey(), bytes.subarray(0, 12));
  cipher.setAAD(context(b));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8');
}
export async function binding(db: PoolClient, group: string) {
  await db.query('select id from groups where id=$1 for share', [group]);
  const { rows } = await db.query<Binding>(
    'select * from communications.whatsapp_connections where group_id=$1 for share',
    [group],
  );
  return rows[0] as Binding | undefined;
}
export async function sender(db: PoolClient, group: string) {
  const b = await binding(db, group);
  if (!b || b.use_shared) return { business: env.WHATSAPP_BUSINESS_ID, phone: env.WHATSAPP_PHONE_ID, custom: false };
  return { business: b.business_id, phone: b.credential ? b.sender_id : null, custom: true };
}
