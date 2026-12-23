import type { WorkspaceModule, WorkspaceModules } from './workspace';

// Keep old revisions addressable when adding a new one. A template is a
// vocabulary and a suggestion, never a subscription or permission grant.
export const WORKSPACE_TEMPLATE_IDS = ['rotary-club@1', 'vsla@1', 'church@1'] as const;
export type WorkspaceTemplateId = (typeof WORKSPACE_TEMPLATE_IDS)[number];
export type WorkspaceTemplateState = { enabled: boolean; templateId: WorkspaceTemplateId | null };

interface WorkspaceTemplate {
  name: string;
  workspace: string;
  members: string;
  modules: Partial<Record<WorkspaceModule, string>>;
  suggested: readonly WorkspaceModule[];
}

export const WORKSPACE_TEMPLATES: Record<WorkspaceTemplateId, WorkspaceTemplate> = {
  'rotary-club@1': {
    name: 'Rotary club',
    workspace: 'Club workspace',
    members: 'Club members',
    modules: { projects: 'Service projects', meetings: 'Club meetings', outreach: 'Club communications' },
    suggested: ['projects', 'meetings', 'outreach', 'programs'],
  },
  'church@1': {
    name: 'Church',
    workspace: 'Church workspace',
    members: 'Congregation',
    modules: { meetings: 'Services and meetings', projects: 'Ministries', outreach: 'Announcements' },
    suggested: ['meetings', 'projects', 'outreach', 'welfare'],
  },
  'vsla@1': {
    name: 'Village savings and loan association',
    workspace: 'Savings group workspace',
    members: 'Group members',
    modules: { meetings: 'Savings meetings', welfare: 'Social fund' },
    suggested: ['savings', 'loans', 'welfare', 'meetings'],
  },
};

export function workspaceTemplate(id: unknown): WorkspaceTemplate | undefined {
  return typeof id === 'string' && Object.hasOwn(WORKSPACE_TEMPLATES, id)
    ? WORKSPACE_TEMPLATES[id as WorkspaceTemplateId]
    : undefined;
}

export function suggestedAdditions(id: WorkspaceTemplateId | null, current: WorkspaceModules) {
  if (current === null) return [];
  return workspaceTemplate(id)?.suggested.filter((module) => !current.includes(module)) ?? [];
}

// Only rename exact destinations. In particular, /sms is just one channel
// within outreach, and /contributions is not interchangeable with dues.
export function workspaceNavLabel(id: WorkspaceTemplateId | null, href: string, fallback: string) {
  const template = workspaceTemplate(id);
  if (!template) return fallback;
  switch (href) {
    case '/members':
      return template.members;
    case '/projects':
      return template.modules.projects ?? fallback;
    case '/meetings':
      return template.modules.meetings ?? fallback;
    case '/communications':
      return template.modules.outreach ?? fallback;
    case '/welfare':
      return template.modules.welfare ?? fallback;
    default:
      return fallback;
  }
}

// Display vocabulary only. The stored role and its permissions remain chairperson.
export function workspaceRoleLabel(id: WorkspaceTemplateId | null, role: string): string {
  if (id === 'rotary-club@1' && role === 'chairperson') return 'President';
  return role === 'chairperson' ? 'Chairperson' : role.replaceAll('_', ' ');
}
