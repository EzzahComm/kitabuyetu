'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ChurchServices } from '@/components/groups/church-services';
import { FocusedDashboard } from '@/components/groups/focused-dashboard';
import { canUseWorkspacePage, isWelfareOnly } from '@/lib/groups/workspace';
import { Sidebar } from '@/components/layout/sidebar';
import { TopBar } from '@/components/layout/topbar';
import { CommandPalette } from '@/components/layout/command-palette';
import { useWorkspaceTemplate } from '@/hooks/use-workspace-template';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useApiClientAuth, useTenantShellGuard } from '@/hooks/use-shell-auth';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const entitlements = useEntitlements();
  const templateId = useWorkspaceTemplate()?.templateId ?? null;

  // Read as values, not as the object: useEntitlements returns a fresh object
  // each render, so depending on it directly would re-run effects endlessly.
  const entitlementsLoading = entitlements.isLoading;
  const reminderOnly = entitlements.reminderOnly;

  // 402: the group's subscription lapsed or was never paid for. Billing is
  // outside the lock precisely so this redirect lands somewhere usable —
  // the user can pick a plan and pay from there. Never redirect while
  // already on /billing, or paying would bounce the page mid-flow.
  useApiClientAuth('/login', () => {
    if (!window.location.pathname.startsWith('/billing')) router.push('/billing');
  });

  // A group holding only Chama Reminder is refused every financial route
  // (migration 140), so this shell would render a page of 402s. Wait for
  // entitlements rather than guessing — a wrong bounce here would eject a
  // legitimate Kitabu Yetu user.
  const billing = pathname === '/billing' || pathname.startsWith('/billing/');
  const redirect =
    !entitlements.isSuccess || billing
      ? null
      : entitlements.has('kitabu_yetu') || entitlements.has('welfare_yetu')
        ? (pathname === '/dashboard' && isWelfareOnly(entitlements.workspaceModules)) ||
          (!entitlements.has('kitabu_yetu') &&
            !['/welfare', '/members', '/groups', '/profile'].includes('/' + pathname.split('/')[1]))
          ? '/welfare'
          : null
        : reminderOnly
          ? '/reminder'
          : entitlements.awaitingReminderPayment
            ? '/reminder/subscription'
            : '/billing';
  const { user, isLoading, isBackoffice } = useTenantShellGuard(redirect);

  if (isLoading || (user && !isBackoffice && entitlementsLoading)) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <div
          role="status"
          aria-label="Loading workspace"
          className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-500"
        />
      </div>
    );
  }

  if (!user || isBackoffice || redirect) return null;

  const { workspaceModules } = entitlements;
  const workspaceUnavailable = !billing && !entitlements.isSuccess;

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        workspaceModules={workspaceModules}
        templateId={templateId}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar onMenuClick={() => setSidebarOpen(true)} />
        <main id="workspace-content" tabIndex={-1} className="min-w-0 flex-1 overflow-y-auto p-4 lg:p-6">
          {workspaceUnavailable ? (
            <div role="alert" className="space-y-3">
              <p>Could not load this group’s workspace.</p>
              <Button variant="outline" onClick={() => void entitlements.refetch()}>
                Retry
              </Button>
            </div>
          ) : !billing && !canUseWorkspacePage(workspaceModules, pathname) ? (
            <div className="space-y-3">
              <h1 className="text-xl font-semibold">This module is unavailable for your group</h1>
              <Button asChild variant="outline">
                <Link href="/dashboard">Back to dashboard</Link>
              </Button>
            </div>
          ) : pathname === '/dashboard' ? (
            <>
              <ChurchServices modules={workspaceModules} templateId={templateId} />
              {workspaceModules ? <FocusedDashboard modules={workspaceModules} templateId={templateId} /> : children}
            </>
          ) : (
            children
          )}
        </main>
      </div>
      {!isWelfareOnly(workspaceModules) && <CommandPalette />}
    </div>
  );
}
