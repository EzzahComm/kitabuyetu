import { withAdminDb } from '@/lib/db';
import { queryAccountBalance } from '@/lib/services/daraja.service';
import { requestWalletSnapshot, recordRequest } from '@/lib/services/wallet-control';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
jest.mock('@/lib/services/daraja.service', () => ({ queryAccountBalance: jest.fn() }));

const original = process.env;
const query = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...original, MPESA_ENV: 'production', MPESA_SHORTCODE: '123456' };
  (withAdminDb as jest.Mock).mockImplementation((fn) => fn({ query }));
});
afterEach(() => {
  process.env = original;
});

it('persists both provider IDs for the configured wallet, never the generated request ID', async () => {
  (queryAccountBalance as jest.Mock).mockResolvedValue({
    responseCode: '0',
    originatorId: 'local',
    conversationId: 'remote',
    originatorConversationId: 'provider',
  });
  await requestWalletSnapshot();
  expect(queryAccountBalance).toHaveBeenCalledWith('123456');
  expect(query).toHaveBeenCalledWith(recordRequest, ['production', '123456', 'provider', 'remote', expect.any(Date)]);
});

it.each([
  ['1', 'remote', 'origin'],
  ['0', ' ', 'origin'],
  ['0', 'remote', ''],
])('rejects unacknowledged or partial requests', async (responseCode, conversationId, originatorConversationId) => {
  (queryAccountBalance as jest.Mock).mockResolvedValue({ responseCode, conversationId, originatorConversationId });
  await expect(requestWalletSnapshot()).rejects.toThrow('not acknowledged');
  expect(query).not.toHaveBeenCalled();
});
