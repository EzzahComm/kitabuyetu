import { handleBalanceResult } from '@/lib/services/mpesa-callbacks.service';
import { withAdminDb } from '@/lib/db';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
jest.mock('@/lib/services/daraja.service', () => ({ assertSafaricomIp: jest.fn() }));

test('balance callback requires both IDs and audits only an updated balance query', async () => {
  const query = jest
    .fn()
    .mockResolvedValueOnce({ rows: [{ id: 'tx', group_id: 'g' }] })
    .mockResolvedValue({ rows: [] });
  (withAdminDb as jest.Mock).mockImplementation((fn) => fn({ query }));
  const Result = { ResultCode: 0, ConversationID: 'provider', OriginatorConversationID: 'origin' };
  await handleBalanceResult({ Result: { ...Result, ConversationID: '' } }, 'ip');
  await handleBalanceResult({ Result: { ...Result, OriginatorConversationID: undefined } }, 'ip');
  expect(query).not.toHaveBeenCalled();
  await handleBalanceResult({ Result }, 'ip');
  await handleBalanceResult({ Result }, 'ip');
  expect(query).toHaveBeenCalledTimes(3);
  expect(query.mock.calls[0][0]).toContain("transaction_type='balance_query' AND status='initiated'");
  expect(query.mock.calls[0][0]).toContain('originator_conversation_id=$3 AND conversation_id=$4');
  expect(query.mock.calls[0][1]).toEqual(['completed', JSON.stringify({ Result }), 'origin', 'provider']);
  expect(query.mock.calls[1][0]).toContain('INSERT INTO audit_logs');
});
