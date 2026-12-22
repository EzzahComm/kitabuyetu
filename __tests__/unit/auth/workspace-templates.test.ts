import { WorkspaceModuleListSchema, WorkspaceUpdateSchema } from '@/lib/groups/workspace.schema';
import {
  WORKSPACE_TEMPLATE_IDS,
  WORKSPACE_TEMPLATES,
  workspaceTemplate,
  workspaceNavLabel,
  suggestedAdditions,
  workspaceRoleLabel,
} from '@/lib/groups/workspace-templates';
import { isFeatureEnabled } from '@/lib/services/feature-flags.service';

it.each(WORKSPACE_TEMPLATE_IDS)('only suggests existing modules for %s', (id) => {
  const { suggested } = WORKSPACE_TEMPLATES[id];
  expect(WorkspaceModuleListSchema.parse(suggested)).toEqual(suggested);
  expect(suggestedAdditions(id, null)).toEqual([]);
  expect(suggestedAdditions(id, [suggested[0]])).toEqual(suggested.slice(1));
  expect(suggestedAdditions(id, [...suggested])).toEqual([]);
});

it('calls a Rotary chairperson President without changing the stored role', () => {
  expect(workspaceRoleLabel('rotary-club@1', 'chairperson')).toBe('President');
  expect(workspaceRoleLabel('vsla@1', 'chairperson')).toBe('Chairperson');
  expect(workspaceRoleLabel(null, 'chairperson')).toBe('Chairperson');
});

it('keeps product and financial labels intact, including for unknown templates', () => {
  expect(workspaceNavLabel('rotary-club@1', '/projects', 'Projects')).toBe('Service projects');
  expect(workspaceNavLabel('rotary-club@1', '/communications', 'Communications')).toBe('Club communications');
  expect(workspaceNavLabel('rotary-club@1', '/sms', 'SMS')).toBe('SMS');
  expect(workspaceNavLabel('rotary-club@1', '/contributions', 'Contributions')).toBe('Contributions');
  expect(workspaceNavLabel('vsla@1', '/welfare', 'Welfare')).toBe('Social fund');
  expect(workspaceNavLabel(null, '/projects', 'Projects')).toBe('Projects');
  expect(workspaceTemplate('constructor')).toBeUndefined();
  expect(workspaceTemplate('rotary-club@2')).toBeUndefined();
});
it('only accepts explicitly selected additions, and permits a label-only reset', () => {
  expect(WorkspaceUpdateSchema.parse({ templateId: null })).toEqual({ templateId: null });
  expect(WorkspaceUpdateSchema.safeParse({ templateId: 'vsla@1', additions: ['meetings', 'meetings'] }).success).toBe(
    false,
  );
  expect(WorkspaceUpdateSchema.safeParse({ templateId: 'vsla@1', additions: ['dues'] }).success).toBe(false);
});
it('can disable a pilot before seeding without changing default flag behaviour', async () => {
  const db = { query: async () => ({ rows: [] }) } as never;
  expect(await isFeatureEnabled(db, 'workspace_templates', { groupId: 'g' }, { missing: false })).toBe(false);
  expect(await isFeatureEnabled(db, 'legacy', { groupId: 'g' })).toBe(true);
});
