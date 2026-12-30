import { withAdminDb } from '@/lib/db';
import {
  getPlatformStats,
  getRiskDashboardData,
  getMonitoringDashboardData,
  getProductRevenueBreakdown,
} from '@/lib/services/admin.service';
jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
jest.mock('@/lib/redis', () => ({
  cached: (_key: string, _ttl: number, load: () => unknown) => load(),
  keys: { cache: jest.fn() },
}));
it.each([getPlatformStats, getRiskDashboardData, getMonitoringDashboardData, getProductRevenueBreakdown])(
  'stops %p after the first connection error',
  async (load) => {
    const query = jest.fn().mockRejectedValue(new Error('transaction failed'));
    jest
      .mocked(withAdminDb)
      .mockImplementation(async (callback) => callback({ query } as unknown as Parameters<typeof callback>[0]));
    await expect(load()).rejects.toThrow('transaction failed');
    expect(query).toHaveBeenCalledTimes(1);
  },
);
