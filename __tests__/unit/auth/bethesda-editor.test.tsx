import { renderToStaticMarkup } from 'react-dom/server';
import { WebsiteEditor } from '@/components/enterprise/website-editor';
import { websites } from '@/lib/website-content';

let mockOrg: string | null = 'bethesda';
let mockBrand = { organizationId: 'bethesda', name: 'Bethesda Ministries', enabled: true };
let mockResult: Record<string, unknown>;
jest.mock('@/lib/auth/context', () => ({ useAuth: () => ({ user: { id: 'staff', organizationId: mockOrg } }) }));
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) =>
    queryKey.includes('branding') ? { data: mockBrand } : mockResult,
}));
jest.mock('@/lib/api/client', () => ({ adminApi: {} }));
jest.mock('@/lib/api/endpoints', () => ({ organizationApi: {} }));
jest.mock('@/components/enterprise/site-editor', () => ({
  SiteEditor: ({ organizationId }: { organizationId: string }) => <div>Draft for {organizationId}</div>,
}));
const render = (platform = false) => renderToStaticMarkup(<WebsiteEditor platform={platform} />);
beforeEach(() => {
  mockOrg = 'bethesda';
  mockResult = { isSuccess: true, data: [] };
});
it('keeps admin and unselected accounts out of the branded editor', () => {
  expect(render(true)).toContain('No public website');
  mockOrg = null;
  expect(render()).toContain('No public website');
});
it('does not fall back on permission errors', () => {
  mockResult = { error: new Error('Denied') };
  expect(render()).toContain('Denied');
});
it('keeps assigned websites in the managed editor', () => {
  mockResult.data = [{ hostname: websites.rotary.hostname, draft: {}, published: {} }];
  expect(render()).toContain(websites.rotary.hostname);
});
it('opens the existing Bethesda draft only with matching white-label access', () => {
  expect(render()).toContain('Draft for bethesda');
  mockOrg = 'another';
  expect(render()).toContain('Unable to load');
  mockBrand = { ...mockBrand, organizationId: 'another', enabled: false };
  expect(render()).toContain('requires Premium+');
});
