import { withDb } from '@/lib/db';
import { analyticsService } from '@/lib/services/analytics.service';

jest.mock('@/lib/db', () => ({ withDb: jest.fn() }));
jest.mock('@/lib/redis', () => ({
  cached: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
  keys: { cache: jest.fn() },
}));

const context = { userId: 'member', groupId: 'group', role: 'chairperson' };

it.each([
  ['executive summary', () => analyticsService.getExecutiveSummary(context, '12mo')],
  ['risk analysis', () => analyticsService.getRiskAnalysis(context)],
] as const)('stops the %s queries when its transaction fails', async (_name, load) => {
  const failure = new Error('query failed');
  const query = jest.fn().mockRejectedValue(failure);
  jest.mocked(withDb).mockImplementation(async (_context, callback) => {
    return callback({ query } as unknown as Parameters<typeof callback>[0]);
  });

  await expect(load()).rejects.toThrow(failure);
  expect(query).toHaveBeenCalledTimes(1);
});
