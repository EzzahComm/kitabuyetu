import { createHmac, randomInt } from 'node:crypto';
import { env } from '@/lib/env';
import { redis } from '@/lib/redis';
import { withAdminDb } from '@/lib/db';
import { sendServiceSms } from '@/lib/services/notifications.service';
import { AppError, UnauthorizedError, ValidationError } from '@/lib/utils/errors';
import { safeNormalizePhone } from '@/lib/utils/phone';
import type { AuthContext } from '@/types/api.types';

// One challenge per account across all groups. Keep the password reset and
// staff sign-in challenges independent, even when they use the same phone.
const issue = `
if redis.call('EXISTS',KEYS[2]) == 1 then return 0 end
local count = redis.call('INCR',KEYS[3])
if count == 1 then redis.call('EXPIRE',KEYS[3],3600) end
if count > 5 then return -1 end
redis.call('SET',KEYS[2],'1','EX',60)
redis.call('HSET',KEYS[1],'hash',ARGV[1],'remaining',5)
redis.call('EXPIRE',KEYS[1],300)
return 1`;

const consume = `
local expected = redis.call('HGET',KEYS[1],'hash')
if not expected then return 0 end
if expected == ARGV[1] then
  redis.call('DEL',KEYS[1])
  return 1
end
if redis.call('HINCRBY',KEYS[1],'remaining',-1) <= 0 then redis.call('DEL',KEYS[1]) end
return 0`;

type Action = { action: 'status' | 'send' } | { action: 'verify'; code: string };

export async function memberPhoneVerification(auth: AuthContext, input: Action) {
  const params = [auth.userId, auth.groupId, auth.sessionVersion, auth.authVersion];
  const active = `m.id=$1 AND m.is_active AND m.session_version=$3 AND EXISTS (
 SELECT 1 FROM group_members gm WHERE gm.member_id=m.id AND gm.group_id=$2 AND gm.is_active AND gm.status='active' AND gm.auth_version=$4)`;
  const member = await withAdminDb(
    async (db) =>
      (
        await db.query<{ phone: string; phone_verified: boolean }>(
          `SELECT m.phone,m.phone_verified FROM members m WHERE ${active}`,
          params,
        )
      ).rows[0],
  );
  if (!member) throw new UnauthorizedError('Please sign in again.');
  const phone = safeNormalizePhone(member.phone);
  if (!phone) throw new ValidationError('Ask your group administrator to correct your registered mobile number.');
  const state = { ending: phone.slice(-4), verified: member.phone_verified };
  if (input.action === 'status' || state.verified) return state;
  const key = `${process.env.REDIS_PREFIX ?? 'ky:'}${process.env.VERCEL_ENV ?? 'local'}:member-phone:{${auth.userId}}`;
  const digest = (code: string) =>
    createHmac('sha256', env.JWT_SECRET)
      .update(JSON.stringify([key, phone, auth.sessionVersion, code]))
      .digest('hex');
  if (input.action === 'send') {
    const code = String(randomInt(100000, 1000000));
    const hash = digest(code);
    const result = await redis.eval<string[], number>(issue, [key, key + ':cooldown', key + ':hour'], [hash]);
    if (result !== 1)
      throw new AppError(
        result === 0 ? 'Wait a minute before requesting another code.' : 'SMS limit reached. Try again in an hour.',
        'PHONE_CODE_LIMIT',
        429,
      );
    const delivery = await sendServiceSms({
      phone,
      memberId: auth.userId,
      notificationType: 'auth_phone_verification',
      redactBody: true,
      body: `Your Kitabu Yetu phone verification code is ${code}. It expires in 5 minutes. Do not share this code.`,
    }).catch(() => ({ sent: false }));
    if (!delivery.sent) {
      // A slow failure must not invalidate a newer resend.
      await redis.eval(
        "if redis.call('HGET',KEYS[1],'hash') == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
        [key],
        [hash],
      );
      throw new AppError('SMS delivery failed. Try again in one minute.', 'PHONE_SMS_FAILED', 503);
    }
    return state;
  }
  if (input.action !== 'verify' || (await redis.eval<string[], number>(consume, [key], [digest(input.code)])) !== 1)
    throw new ValidationError('Incorrect or expired code. After five unsuccessful attempts, request a new code.');
  await withAdminDb(async (db) => {
    const updated = await db.query(
      `UPDATE members m SET phone_verified=true WHERE ${active} AND m.phone=$5 AND NOT m.phone_verified`,
      [...params, member.phone],
    );
    if (updated.rowCount !== 1) throw new ValidationError('Account changed. Reload Settings and try again.');
    await db.query(
      "INSERT INTO audit_logs(group_id,actor_id,action,resource_type,resource_id) VALUES($1,$2,'member.phone_verified','member',$2)",
      [auth.groupId, auth.userId],
    );
  });
  return { ...state, verified: true };
}
