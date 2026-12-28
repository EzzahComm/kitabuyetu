import { renderToStaticMarkup } from 'react-dom/server';
import { ChurchServices } from '@/components/groups/church-services';
import type { WorkspaceModules } from '@/lib/groups/workspace';
let mockRole = 'chairperson';
jest.mock('@/lib/auth/context', () => ({
  useAuth: () => ({ user: { groupRole: mockRole, groupName: 'Test church' } }),
  isTenantUser: () => true,
}));
function render(modules: WorkspaceModules) {
  return renderToStaticMarkup(<ChurchServices modules={modules} templateId="church@1" />);
}
it('uses active church name and links the existing services', () => {
  expect(render(['outreach'])).toContain('Test church');
  expect(render(null)).toContain('/accounting');
  expect(render(['outreach'])).toContain('/whatsapp');
  expect(render(['meetings'])).not.toContain('/whatsapp');
});
it('hides church administration for other templates and roles', () => {
  expect(renderToStaticMarkup(<ChurchServices modules={null} templateId={null} />)).toBe('');
  mockRole = 'member';
  expect(render(null)).toBe('');
});
