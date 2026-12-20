import { renderToStaticMarkup } from 'react-dom/server';
import { CustomerSetup } from '@/components/enterprise/customer-setup';

const mockSetup = {
  progress: 40,
  score: 28,
  band: 'At risk',
  needsHelp: true,
  steps: [{ label: 'Link your first group', done: false, href: '/enterprise/groups' }],
};
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: { setup: mockSetup } }) }));
jest.mock('@/lib/api/client', () => ({ adminApi: {} }));

it('renders progress and task links without internal recommendations in the customer card', () => {
  const html = renderToStaticMarkup(<CustomerSetup />);
  expect(html).toContain('value="40"');
  expect(html).toContain('href="/enterprise/groups"');
  expect(html).not.toContain('At risk');
  expect(html).not.toContain('Follow up');
});
it('shows staff a score and a next action without cross-portal links', () => {
  const html = renderToStaticMarkup(<CustomerSetup organizationId="example" />);
  expect(html).toContain('At risk');
  expect(html).toContain('28/100');
  expect(html).toContain('Follow up');
  expect(html).not.toContain('/enterprise/groups');
});
