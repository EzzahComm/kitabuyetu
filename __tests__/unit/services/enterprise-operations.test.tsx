import { renderToStaticMarkup } from 'react-dom/server';
import OperationsPage from '@/app/(admin)/admin/operations/page';
const mockUser = { id: 'one', platformRole: 'ceo' };
const mockQuery = {
  isError: false,
  data: {
    days: 90,
    as_of: '2026-12-14T05:00:00Z',
    customers: 4,
    ready: 3,
    receipts: '1234.50',
    review: 2,
    jobs: { platform_delivery: 1 },
    wa: { read: 2, delivered: 3 },
    social: { accepted: 2 },
    sheets: [{ book: 'finance', last: null }],
    deliveries: [],
    flags: {},
  },
};
jest.mock('@/lib/auth/context', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/hooks/use-admin', () => ({ adminFetch: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({ useQuery: () => mockQuery }));
beforeEach(() => {
  mockUser.platformRole = 'ceo';
  mockQuery.isError = false;
});
it('reports assessment coverage, failure retention and missing sync evidence', () => {
  const html = renderToStaticMarkup(<OperationsPage />);
  expect(html).toContain('75%');
  expect(html).toContain('Needs attention');
  expect(html).toContain('Automation failures · last 30 days');
  expect(html).toContain('No record');
  expect(html).toContain('Verify publication separately');
});
it('hides cached reports on lost access or failed refresh', () => {
  mockUser.platformRole = 'organization_coordinator';
  expect(renderToStaticMarkup(<OperationsPage />)).not.toContain('M-Pesa receipts');
  mockUser.platformRole = 'super_admin';
  mockQuery.isError = true;
  expect(renderToStaticMarkup(<OperationsPage />)).not.toContain('M-Pesa receipts');
});
