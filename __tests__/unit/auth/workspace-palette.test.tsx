import { renderToStaticMarkup } from 'react-dom/server';
import { CommandPalette } from '@/components/layout/command-palette';
import type { CommandPaletteGroup } from '@/components/shared/command-palette';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';

jest.mock('next/navigation', () => ({ useRouter: () => ({}) }));
jest.mock('@/lib/auth/context', () => ({ useAuth: () => ({}) }));
jest.mock('@/lib/api/endpoints', () => ({ authApi: {} }));
jest.mock('@/hooks/use-entitlements', () => ({
  useEntitlements: () => ({ workspaceModules: ['welfare', 'meetings'] }),
}));
jest.mock('@/hooks/use-workspace-template', () => ({ useWorkspaceTemplate: jest.fn() }));
jest.mock('@/components/shared/command-palette', () => ({
  createCommandPalette: (_event: string, useGroups: () => CommandPaletteGroup[]) => ({
    CommandPalette: () =>
      useGroups()[0]
        .commands.map((c) => `[${c.label}|${c.keywords}]`)
        .join(''),
  }),
}));

it('keeps the standard search terms and hides unavailable destinations when switching templates', () => {
  jest.mocked(useWorkspaceTemplate).mockReturnValue({ enabled: true, templateId: 'vsla@1' });
  const vsla = renderToStaticMarkup(<CommandPalette />);
  expect(vsla).toContain('[Social fund|Welfare ');
  expect(vsla).toContain('[Savings meetings|Meetings ');
  expect(vsla).toContain('[Workspace modules|');
  jest.mocked(useWorkspaceTemplate).mockReturnValue({ enabled: true, templateId: 'rotary-club@1' });
  const club = renderToStaticMarkup(<CommandPalette />);
  expect(club).toContain('[Club meetings|');
  expect(club).not.toContain('Service projects');
  expect(club).not.toContain('Club communications');
  jest.mocked(useWorkspaceTemplate).mockReturnValue(undefined);
  expect(renderToStaticMarkup(<CommandPalette />)).toContain('[Meetings|');
});
