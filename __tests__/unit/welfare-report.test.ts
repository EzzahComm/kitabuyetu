import type { NextRequest } from 'next/server';
import { GET } from '@/app/api/v1/welfare/report/route';
import { forecast, reportCSV, arrearsCSV, type FundReport } from '@/lib/welfare/report';
const mockAccess = jest.fn();
const mockReport = jest.fn();
jest.mock('@/lib/auth/welfare-access', () => ({
  withWelfareAccess: (_: unknown, permission: string, run: (ctx: unknown) => unknown) => {
    mockAccess(permission);
    return run({ groupId: 'group', userId: 'officer' });
  },
}));
jest.mock('@/lib/services/welfare-report', () => ({ welfareReport: (...args: unknown[]) => mockReport(...args) }));
jest.mock('@/lib/utils/response', () => ({ ok: (data: unknown) => data }));
const report: FundReport = {
  generated: '2026-06-10T00:00:00Z',
  collected: '1000',
  paid: '400',
  balance: '600',
  reserved: '500',
  available: '100',
  pending: 2,
  months: [10000, 10.01, 20.02, 30.03, 50000].map((receipts, i) => ({
    month: '2026-0' + (i + 2),
    receipts,
    payouts: 50,
  })),
  committee: { approvals: 2, rejections: 0, reviewers: 2, reviewed: 1, hours: 0 },
};
it('uses available funds and three completed months, ignoring the current month', () => {
  expect(forecast(report, 100)).toEqual({ income: 60.06, costs: 150, projected: 10.06 });
  expect(forecast(report, 50).projected).toBe(-19.97);
  expect(forecast(report, 0).projected).toBe(-50);
});
it('exports safe names, signed numeric results and committee votes', () => {
  const csv = reportCSV(report, '=SUM(1,2)', 50);
  expect(csv).toContain("'=SUM(1,2)");
  expect(csv).toContain('50,-19.97');
  expect(csv).toContain('"Totals",1,2,2,0,0');
});
it('distinguishes closed dues and current obligations in the export', () => {
  const csv = arrearsCSV(
    [{ member_name: '@member', today: '2026-05-02', start_month: '2026-03', monthly_due: '100', paid: '150' }],
    'Fund',
  );
  expect(csv).toContain("'@member");
  expect(csv).toContain('150,50,150,0');
});
const get = (scheme: string) =>
  GET({ nextUrl: new URL('https://example.org/?groupId=another&schemeId=' + scheme) } as unknown as NextRequest);
it('requires management and takes the group from the session', async () => {
  await get('general');
  expect(mockAccess).toHaveBeenCalledWith('welfare.manage');
  expect(mockReport).toHaveBeenCalledWith({ groupId: 'group', userId: 'officer' }, 'general');
});
it('rejects invalid scheme filters', async () => {
  mockReport.mockClear();
  await expect(get('all')).rejects.toThrow();
  expect(mockReport).not.toHaveBeenCalled();
});
