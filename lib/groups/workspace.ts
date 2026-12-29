export const WORKSPACE_MODULES = [
  'welfare',
  'loans',
  'projects',
  'savings',
  'investments',
  'meetings',
  'outreach',
  'programs',
] as const;

export type WorkspaceModule = (typeof WORKSPACE_MODULES)[number];
export type WorkspaceModules = WorkspaceModule[] | null;

export const WORKSPACE_LABELS: Record<WorkspaceModule, string> = {
  welfare: 'Welfare',
  loans: 'Loans',
  projects: 'Projects',
  savings: 'Savings and shares',
  investments: 'Investments',
  meetings: 'Meetings',
  outreach: 'Communications and outreach',
  programs: 'Organization programs',
};

export const WORKSPACE_LINKS: Record<WorkspaceModule, string> = {
  welfare: '/welfare',
  loans: '/loans',
  projects: '/projects',
  savings: '/contributions',
  investments: '/investments',
  meetings: '/meetings',
  outreach: '/sms',
  programs: '/programs',
};

export function workspaceLabel(modules: WorkspaceModules | undefined): string {
  return modules?.map((module) => WORKSPACE_LABELS[module]).join(', ') ?? 'Full workspace';
}

const uiModules: Record<string, WorkspaceModule> = {
  welfare: 'welfare',
  loans: 'loans',
  'credit-scores': 'loans',
  projects: 'projects',
  contributions: 'savings',
  shares: 'savings',
  dividends: 'savings',
  'data-import': 'savings',
  investments: 'investments',
  meetings: 'meetings',
  programs: 'programs',
  crm: 'outreach',
  email: 'outreach',
  marketing: 'outreach',
  sms: 'outreach',
  whatsapp: 'outreach',
  communications: 'outreach',
  campaigns: 'outreach',
  payouts: 'savings',
};

export function canUseWorkspacePage(modules: WorkspaceModules, pathname: string): boolean {
  if (modules === null) return true;
  const area = pathname.split('/')[1];
  return !Object.hasOwn(uiModules, area) || modules.includes(uiModules[area]);
}

const coreApi = new Set([
  'auth',
  'billing',
  'members',
  'accounting',
  'analytics',
  'reports',
  'settings',
  'website',
  'treasury',
  'payment-requests',
  'jurisdictions',
]);

export type WorkspaceRequirement = WorkspaceModule | readonly WorkspaceModule[] | 'unavailable';

export function requiredWorkspaceModule(pathname: string): WorkspaceRequirement | null {
  const [, api, version, area, endpoint] = pathname.split('/');
  if (api !== 'api' || version !== 'v1' || !area || coreApi.has(area)) return null;
  if (area === 'sms' && endpoint === 'credits') return ['outreach', 'welfare'];
  if (area === 'contributions' && endpoint === 'plan') return ['savings', 'welfare'];
  if (area === 'groups') {
    return endpoint === 'programs' || endpoint === 'program-invitations' ? 'programs' : null;
  }
  if (area === 'mpesa') return endpoint === 'airtime' ? 'outreach' : null;
  if (area === 'me') {
    if (endpoint === 'notifications') return null;
    return endpoint === 'goals' ? 'savings' : null;
  }
  if (
    area === 'fines' ||
    area === 'shares' ||
    area === 'share-classes' ||
    area === 'import' ||
    area === 'member-payouts'
  ) {
    return 'savings';
  }
  return Object.hasOwn(uiModules, area) ? uiModules[area] : 'unavailable';
}

export function isWelfareOnly(modules: WorkspaceModules) {
  return modules?.length === 1 && modules[0] === 'welfare';
}
