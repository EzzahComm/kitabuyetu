'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  FolderKanban,
  Users,
  CreditCard,
  Landmark,
  BookOpen,
  MessageSquare,
  BarChart2,
  Settings,
  LogOut,
  Receipt,
  Mail,
  Heart,
  TrendingUp,
  Calendar,
  Vault,
  Coins,
  ReceiptText,
  Gauge,
  Upload,
  Smartphone,
  Inbox,
  RefreshCw,
} from 'lucide-react';
import { canUseWorkspacePage } from '@/lib/groups/workspace';
import { workspaceNavLabel } from '@/lib/groups/workspace-templates';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';
import { useHasPermission } from '@/lib/auth/use-permission';
import { usePermissionMap } from './sidebar';
import { useAuth } from '@/lib/auth/context';
import { authApi } from '@/lib/api/endpoints';
import { createCommandPalette, type CommandPaletteGroup } from '@/components/shared/command-palette';

/**
 * Global ⌘K / Ctrl-K command palette for the tenant dashboard — a
 * configuration wrapper around the shared shell in
 * components/shared/command-palette.tsx (the same shell components/admin's
 * palette uses). Only the command set, role-conditional entries, and the
 * open-event name are dashboard-specific.
 */
function useDashboardCommandGroups(): CommandPaletteGroup[] {
  const router = useRouter();
  const grants = usePermissionMap();
  const mpesa = grants['mpesa.view'];
  const accounting = grants['accounting.manage'];
  const investments = grants['investments.view'];
  const canSend = useHasPermission('treasury.manage');
  const { logout, refreshToken } = useAuth();
  const { workspaceModules } = useEntitlements();
  const templateId = useWorkspaceTemplate()?.templateId ?? null;

  const go = React.useCallback((href: string) => () => router.push(href), [router]);

  return React.useMemo<CommandPaletteGroup[]>(() => {
    const goTo: CommandPaletteGroup = {
      heading: 'Go to',
      commands: [
        { id: 'dash', label: 'Dashboard', icon: LayoutDashboard, keywords: 'home overview', run: go('/dashboard') },
        {
          id: 'contributions',
          label: 'Contributions',
          icon: CreditCard,
          keywords: 'savings deposits',
          run: go('/contributions'),
        },
        { id: 'loans', label: 'Loans', icon: Landmark, keywords: 'lending disbursement repayment', run: go('/loans') },
        {
          id: 'projects',
          label: 'Projects',
          icon: FolderKanban,
          keywords: 'budget status deadline',
          run: go('/projects'),
        },
        { id: 'mpesa', label: 'M-Pesa', icon: Smartphone, keywords: 'stk paybill b2c transactions', run: go('/mpesa') },
        { id: 'members', label: 'Members', icon: Users, keywords: 'people accounts', run: go('/members') },
        { id: 'welfare', label: 'Welfare', icon: Heart, keywords: 'welfare fund', run: go('/welfare') },
        { id: 'shares', label: 'Shares', icon: Coins, keywords: 'share classes capital', run: go('/shares') },
        {
          id: 'dividends',
          label: 'Dividends',
          icon: ReceiptText,
          keywords: 'payouts distributions',
          run: go('/dividends'),
        },
        { id: 'treasury', label: 'Treasury', icon: Vault, keywords: 'cash funds', run: go('/treasury') },
        {
          id: 'accounting',
          label: 'Accounting',
          icon: BookOpen,
          keywords: 'ledger journal trial balance',
          run: go('/accounting'),
        },
        { id: 'billing', label: 'Billing', icon: Receipt, keywords: 'plan subscription invoice', run: go('/billing') },
        { id: 'analytics', label: 'Analytics', icon: BarChart2, keywords: 'charts insights', run: go('/analytics') },
        {
          id: 'credit-scores',
          label: 'Credit scores',
          icon: Gauge,
          keywords: 'risk scoring',
          run: go('/credit-scores'),
        },
        {
          id: 'investments',
          label: 'Investments',
          icon: TrendingUp,
          keywords: 'portfolio returns',
          run: go('/investments'),
        },
        { id: 'reports', label: 'Reports', icon: BarChart2, keywords: 'statements exports', run: go('/reports') },
        { id: 'meetings', label: 'Meetings', icon: Calendar, keywords: 'minutes attendance', run: go('/meetings') },
        { id: 'sms', label: 'SMS', icon: MessageSquare, keywords: 'text messages templates', run: go('/sms') },
        {
          id: 'communications',
          label: 'Communications',
          icon: MessageSquare,
          keywords: 'outreach wallet',
          run: go('/communications'),
        },
        { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare, keywords: 'messages chat', run: go('/whatsapp') },
        { id: 'email', label: 'Email', icon: Mail, keywords: 'campaigns templates logs', run: go('/email') },
        {
          id: 'data-import',
          label: 'Data import',
          icon: Upload,
          keywords: 'csv migration bulk upload',
          run: go('/data-import'),
        },
        { id: 'settings', label: 'Settings', icon: Settings, keywords: 'profile preferences', run: go('/settings') },
        {
          id: 'settings/workspace',
          label: 'Workspace modules',
          icon: LayoutDashboard,
          keywords: 'settings templates terminology',
          run: go('/settings/workspace'),
        },
      ],
    };

    // The Funding Portal entry lived here pointing at /organization. That
    // screen moved to the Organizations portal (/enterprise/funding) and is
    // reached from its own sidebar — this palette serves the GROUP portal, so
    // offering a jump into a different portal's screen would just 403 anyone
    // whose session isn't an organization one.

    const actions: CommandPaletteGroup = {
      heading: 'Actions',
      commands: [
        ...(canSend
          ? [
              {
                id: 'send-money',
                label: 'Send money',
                icon: Vault,
                keywords: 'phone paybill till vendor',
                run: go('/treasury?send=1'),
              },
            ]
          : []),
        {
          id: 'unrouted',
          label: 'View unrouted M-Pesa payments',
          hint: 'M-Pesa',
          icon: Inbox,
          keywords: 'unmatched pending',
          run: go('/mpesa/unrouted'),
        },
        {
          id: 'reconcile',
          label: 'Run M-Pesa reconciliation',
          hint: 'M-Pesa',
          icon: RefreshCw,
          keywords: 'stk paybill sweep',
          run: go('/mpesa/reconciliations'),
        },
        {
          id: 'signout',
          label: 'Sign out',
          icon: LogOut,
          keywords: 'logout exit',
          run: async () => {
            try {
              await authApi.logout(refreshToken ?? undefined);
            } catch {}
            logout();
          },
        },
      ],
    };

    const visible: Record<string, boolean> = {
      mpesa,
      treasury: mpesa,
      accounting,
      investments,
      unrouted: mpesa,
      reconcile: accounting,
    };
    actions.commands = actions.commands.filter(({ id }) => visible[id] !== false);
    const commands = goTo.commands
      .filter(({ id }) => visible[id] !== false)
      .filter(({ id }) => canUseWorkspacePage(workspaceModules, `/${id}`))
      .map((command) => {
        const label = workspaceNavLabel(templateId, `/${command.id}`, command.label);
        // Keep the standard term searchable when a group chooses different wording.
        return label === command.label
          ? command
          : { ...command, label, keywords: `${command.label} ${command.keywords ?? ''}` };
      });
    return [{ ...goTo, commands }, actions];
  }, [mpesa, accounting, investments, canSend, go, logout, refreshToken, workspaceModules, templateId]);
}

export const { CommandPalette, openCommandPalette } = createCommandPalette(
  'open-dashboard-command-palette',
  useDashboardCommandGroups,
);
