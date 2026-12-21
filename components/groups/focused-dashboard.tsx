'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { workspaceTemplate, type WorkspaceTemplateId } from '@/lib/groups/workspace-templates';
import { WORKSPACE_LABELS, WORKSPACE_LINKS, type WorkspaceModule } from '@/lib/groups/workspace';

export function FocusedDashboard({
  modules,
  templateId,
}: {
  modules: WorkspaceModule[];
  templateId: WorkspaceTemplateId | null;
}) {
  const template = workspaceTemplate(templateId);
  const { user } = useAuth();
  const canSend = useHasPermission('treasury.manage');
  const canViewReports = useHasPermission('reports.view');
  const canNominate = useHasPermission('welfare.request');
  const links = modules.map((module) => ({
    label: template?.modules[module] ?? WORKSPACE_LABELS[module],
    href: WORKSPACE_LINKS[module],
  }));
  if (modules.includes('welfare') && canNominate) {
    links.push({ label: 'Last Mile beneficiaries', href: '/welfare#last-mile-beneficiaries' });
  }
  return (
    <div className="space-y-6">
      <PageHeader
        title={isTenantUser(user) ? user.groupName : 'Group dashboard'}
        description={template?.workspace ?? 'Group workspace'}
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[
          ...links,
          ...(canSend ? [{ label: 'Send money', href: '/treasury?send=1' }] : []),
          { label: template?.members ?? 'Members', href: '/members' },
          ...(canViewReports ? [{ label: 'Reports', href: '/reports' }] : []),
        ].map(({ label, href }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center justify-between rounded-lg border bg-card px-5 py-4 text-sm font-semibold hover:border-primary/50 hover:bg-accent"
          >
            {label}
            <ArrowRight size={16} aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
