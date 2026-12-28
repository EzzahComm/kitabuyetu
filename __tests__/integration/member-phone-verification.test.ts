jest.mock('@/lib/sms/provider', () => ({ activeSmsProvider: () => 'textsms', sendSingleSms: jest.fn() }));
jest.mock('@/lib/redis', () => ({ redis: { eval: jest.fn() } }));
import { GET, POST } from '@/app/api/v1/auth/phone-verification/route';
import { redis } from '@/lib/redis';
import { sendSingleSms } from '@/lib/sms/provider';
import { buildRequest, authHeaders } from './helpers/request';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

const path = '/api/v1/auth/phone-verification';
const sms = sendSingleSms as jest.Mock;
const evaluate = redis.eval as jest.Mock;
beforeAll(resetDatabase);
beforeEach(() => {
  sms.mockReset().mockResolvedValue({ success: true });
  evaluate.mockReset();
});

async function account(role: 'treasurer' | 'member') {
  const { groupId, officerId } = await createTestGroup('treasurer');
  const userId = role === 'member' ? await addGroupOfficer(groupId, officerId, 'member') : officerId;
  const [row] = await rawQuery<{ phone: string; session_version: number; auth_version: number }>(
    'SELECT m.phone,m.session_version,gm.auth_version FROM members m JOIN group_members gm ON gm.member_id=m.id WHERE m.id=$1',
    [userId],
  );
  const headers = authHeaders({
    userId,
    groupId,
    role,
    sessionVersion: row.session_version,
    authVersion: row.auth_version,
  });
  const post = (body: unknown) => POST(buildRequest(path, { headers, method: 'POST', body }));
  const status = async () => (await (await GET(buildRequest(path, { headers }))).json()).data;
  return { post, status, userId, phone: row.phone };
}

it.each(['member', 'treasurer'] as const)('verifies only the signed-in %s and redacts the SMS ledger', async (role) => {
  const { post, status, userId, phone } = await account(role);
  expect(await status()).toEqual({ verified: false, ending: phone.slice(-4) });
  expect((await post({ action: 'send', phone: '254700000111' })).status).toBe(422);
  expect(sms).not.toHaveBeenCalled();
  evaluate.mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockResolvedValueOnce(1);
  const response = await post({ action: 'send' });
  const { mobile, message } = sms.mock.calls[0][0];
  expect(mobile).toBe(phone);
  const code = message.match(/\d{6}/)[0];
  expect(await response.text()).not.toContain(code);
  expect(
    await rawQuery(
      "SELECT message_text FROM sms_usage_logs WHERE member_id=$1 AND notification_type='auth_phone_verification'",
      [userId],
    ),
  ).toEqual([{ message_text: '[Verification code redacted]' }]);
  expect((await post({ action: 'send' })).status).toBe(429);
  expect((await post({ action: 'verify', code })).status).toBe(200);
  expect(await status()).toEqual({ verified: true, ending: phone.slice(-4) });
  expect(
    await rawQuery("SELECT actor_id FROM audit_logs WHERE actor_id=$1 AND action='member.phone_verified'", [userId]),
  ).toEqual([{ actor_id: userId }]);
  await post({ action: 'send' });
  expect(sms).toHaveBeenCalledTimes(1);
});
it('rejects stale sessions and does not mark failed delivery verified', async () => {
  const { post, status, userId } = await account('member');
  evaluate.mockResolvedValueOnce(1);
  sms.mockResolvedValueOnce({ success: false });
  expect((await post({ action: 'send' })).status).toBe(503);
  expect((await status()).verified).toBe(false);
  await rawQuery('UPDATE members SET session_version=session_version+1 WHERE id=$1', [userId]);
  expect((await post({ action: 'send' })).status).toBe(401);
  expect(sms).toHaveBeenCalledTimes(1);
});
