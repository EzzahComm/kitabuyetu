'use client';
import { isWelfareOnly } from '@/lib/groups/workspace';

import { workspaceNavLabel, type WorkspaceTemplateId } from '@/lib/groups/workspace-templates';
import { canUseWorkspacePage, type WorkspaceModules } from '@/lib/groups/workspace';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BookOpen,
  Building,
  Calendar,
  BarChart3,
  ScatterChart,
  ClipboardList,
  Coins,
  Contact,
  CreditCard,
  Gauge,
  GitCommitVertical,
  Heart,
  Landmark,
  LayoutDashboard,
  FolderKanban,
  Mail,
  Megaphone,
  MessageSquare,
  Receipt,
  Settings,
  Smartphone,
  TrendingUp,
  Upload,
  Users,
  Vault,
  Wallet,
  Zap,
  HandCoins,
} from 'lucide-react';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { BrandLockup } from '@/components/branding/BrandLockup';
import { PortalSidebar, type PortalNavItem, type PortalNavSection } from '@/components/shared/portal-sidebar';
import { GroupSwitcher } from './group-switcher';

/** Filter restricted links at every depth before rendering the navigation. */
type ConfigNavItem = Omit<PortalNavItem, 'children'> & {
  requires?: string;
  children?: ConfigNavItem[];
};
interface ConfigNavSection {
  title: string | null;
  items: ConfigNavItem[];
}

// Navigation reorganized by user intent (SIMPLIFICATION_AND_RBAC_AUDIT.md §5.1):
// - 7 primary items max
// - Finance (6 core items) + Engage (outreach/community) + Advanced (power users)
//   + Settings (config) as collapsible groups
// - Replaces the old 4-section (Money/Insights/Engage) flat-20-item layout, and the
//   cluttered 15-item "More" menu that forced scrolling
const NAV: ConfigNavSection[] = [
  {
    title: null,
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/members', label: 'Members', icon: Users },
      { href: '/contributions', label: 'Contributions', icon: CreditCard },
      { href: '/loans', label: 'Loans', icon: Landmark },
      { href: '/projects', label: 'Projects', icon: FolderKanban },
      {
        href: '#',
        label: 'Finance',
        icon: Wallet,
        children: [
          // M-Pesa and Treasury both read from the mpesa.view-gated
          // transactions/balance endpoints — member/secretary roles never
          // hold that permission (verified against roles.permissions), so
          // the link is disabled rather than leading to a 403 on arrival.
          { href: '/mpesa', label: 'M-Pesa', icon: Smartphone, requires: 'mpesa.view' },
          { href: '/treasury', label: 'Treasury', icon: Vault, requires: 'mpesa.view' },
          { href: '/payouts', label: 'Disbursements', icon: HandCoins, requires: 'member_payouts.manage' },
          { href: '/welfare', label: 'Welfare', icon: Heart },
          { href: '/shares', label: 'Shares', icon: Coins },
          { href: '/dividends', label: 'Dividends', icon: Receipt },
          { href: '/accounting', label: 'Accounting', icon: BookOpen, requires: 'accounting.manage' },
        ],
      },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
      {
        href: '#',
        label: 'Engage',
        icon: Megaphone,
        children: [
          { href: '/meetings', label: 'Meetings', icon: Calendar },
          // Recruitment/membership programs an organization runs (migration
          // 206) — distinct from the public /ecosystem/programs campaign
          // pages and from the org-side Funding Portal's own "programs"
          // (funding_programs, a budget concept).
          { href: '/programs', label: 'Programs', icon: ClipboardList },
          { href: '/crm', label: 'Contacts', icon: Contact },
          { href: '/crm/pipeline', label: 'Pipeline', icon: GitCommitVertical },
          { href: '/marketing', label: 'Marketing', icon: Megaphone },
          { href: '/marketing/automation', label: 'Automation', icon: Zap },
          { href: '/marketing/analytics', label: 'Marketing analytics', icon: ScatterChart },
          { href: '/sms', label: 'SMS', icon: MessageSquare },
          { href: '/communications', label: 'Communications', icon: MessageSquare },
          { href: '/whatsapp', label: 'WhatsApp', icon: MessageSquare },
          { href: '/email', label: 'Email', icon: Mail },
        ],
      },
      {
        href: '#',
        label: 'Advanced',
        icon: Gauge,
        children: [
          { href: '/investments', label: 'Investments', icon: TrendingUp, requires: 'investments.view' },
          { href: '/credit-scores', label: 'Credit scores', icon: Gauge },
          { href: '/analytics', label: 'Analytics', icon: BarChart3 },
          { href: '/data-import', label: 'Data import', icon: Upload },
        ],
      },
      {
        href: '#',
        label: 'Settings',
        icon: Settings,
        children: [
          { href: '/billing', label: 'Billing', icon: Receipt },
          { href: '/settings', label: 'Settings', icon: Settings },
          { href: '/settings/workspace', label: 'Workspace modules', icon: LayoutDashboard },
          { href: '/settings/organization', label: 'Organization', icon: Building },
        ],
      },
    ],
  },
];

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  workspaceModules: WorkspaceModules;
  templateId: WorkspaceTemplateId | null;
}

// Every `requires` value used in NAV above needs its own hook call (rules of
// hooks forbid calling useHasPermission in a loop), resolved into this map.
export function usePermissionMap(): Record<string, boolean> {
  return {
    'mpesa.view': useHasPermission('mpesa.view'),
    'accounting.manage': useHasPermission('accounting.manage'),
    'member_payouts.manage': useHasPermission('member_payouts.manage'),
    'investments.view': useHasPermission('investments.view'),
  };
}

function resolveNav(
  sections: ConfigNavSection[],
  granted: Record<string, boolean>,
  modules: WorkspaceModules,
  templateId: WorkspaceTemplateId | null,
): PortalNavSection[] {
  const allowed = (item: ConfigNavItem) =>
    canUseWorkspacePage(modules, item.href) && (!item.requires || granted[item.requires]);
  const resolveItem = (item: ConfigNavItem): PortalNavItem => ({
    ...item,
    label: workspaceNavLabel(templateId, item.href, item.label),

    children: item.children?.filter(allowed).map(resolveItem),
  });
  return sections.map((s) => ({
    ...s,
    items: s.items
      .filter(allowed)
      .map(resolveItem)
      .filter((item) => !item.children || item.children.length > 0),
  }));
}

export function Sidebar({ open, onClose, workspaceModules, templateId }: SidebarProps) {
  const pathname = usePathname();
  const { user } = useAuth();
  const granted = usePermissionMap();

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');

  // The Funding Portal used to be appended here as an "Ecosystem" section for
  // organization_coordinator. It has moved to the Organizations (enterprise)
  // portal at /enterprise/funding, where the rest of the organization surface
  // lives — this is the GROUP portal, and a funder's view of their programs
  // was never a group-scoped screen.
  const sections = resolveNav(NAV, granted, workspaceModules, templateId);

  return (
    <PortalSidebar
      open={open}
      onClose={onClose}
      variant="dark"
      widthExpanded="w-64"
      sections={sections}
      isActive={isActive}
      logo={() => (
        <Link
          href="/dashboard"
          className="flex items-center gap-2 min-w-0"
          aria-label={isWelfareOnly(workspaceModules) ? 'Welfare Yetu dashboard' : 'Kitabu Yetu dashboard'}
        >
          {isWelfareOnly(workspaceModules) ? (
            <span className="text-xl font-semibold text-white">Welfare Yetu</span>
          ) : (
            <BrandLockup size={28} tone="dark" />
          )}
        </Link>
      )}
      preNav={isTenantUser(user) ? <GroupSwitcher /> : null}
    />
  );
}
