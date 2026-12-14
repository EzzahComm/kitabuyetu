'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { api } from '@/lib/api/client';
import {
  WORKSPACE_LABELS,
  WORKSPACE_MODULES,
  type WorkspaceModule,
  type WorkspaceModules,
} from '@/lib/groups/workspace';
import {
  WORKSPACE_TEMPLATE_IDS,
  WORKSPACE_TEMPLATES,
  suggestedAdditions,
  workspaceTemplate,
  type WorkspaceTemplateId,
  type WorkspaceTemplateState,
} from '@/lib/groups/workspace-templates';
import { useWorkspaceTemplate, templateKey } from '@/hooks/use-workspace-template';
import { billingKeys } from '@/hooks/use-billing';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/lib/utils';

export default function WorkspaceSettingsPage() {
  const { user } = useAuth();
  const { workspaceModules } = useEntitlements();
  const template = useWorkspaceTemplate();
  const groupId = isTenantUser(user) ? user.groupId : undefined;
  return (
    <WorkspaceSettings
      key={groupId}
      groupId={groupId}
      template={template}
      modules={workspaceModules}
      canManage={isTenantUser(user) && user.groupRole === 'chairperson'}
    />
  );
}

function WorkspaceSettings({
  groupId,
  modules,
  canManage,
  template,
}: {
  groupId?: string;
  modules: WorkspaceModules;
  canManage: boolean;
  template?: WorkspaceTemplateState;
}) {
  const [choice, setChoice] = useState<WorkspaceTemplateId | null | undefined>();
  const templateId = choice === undefined ? (template?.templateId ?? null) : choice;
  const preview = template && workspaceTemplate(templateId);
  const changed = template && templateId !== template.templateId;
  const suggested = suggestedAdditions(templateId, modules);
  const [selected, setSelected] = useState<WorkspaceModule[]>([]);
  const { toast } = useToast();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () =>
      api.patch(
        '/settings/workspace',
        changed ? { templateId, additions: selected.length ? selected : undefined } : selected,
      ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: [...billingKeys.entitlements, groupId] }),
        qc.invalidateQueries({ queryKey: templateKey(groupId) }),
      ]);
      setChoice(undefined);
      setSelected([]);
      toast({ title: 'Workspace updated' });
    },
    onError: (error) =>
      toast({ title: 'Could not update workspace', description: getErrorMessage(error), variant: 'destructive' }),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workspace modules"
        description={
          modules === null
            ? 'Your group uses the full workspace.'
            : 'View your group’s modules and add capabilities as you need them.'
        }
      />
      <Card>
        <CardContent className="space-y-4 pt-5">
          {template && (
            <div className="space-y-2">
              <label className="block text-sm font-semibold" htmlFor="workspace-template">
                Workspace template
              </label>
              <select
                id="workspace-template"
                className="w-full max-w-md rounded-md border bg-background p-2 text-sm"
                value={templateId ?? ''}
                disabled={!canManage || save.isPending}
                onChange={(event) => {
                  const value = event.target.value;
                  setChoice(WORKSPACE_TEMPLATE_IDS.find((id) => id === value) ?? null);
                  setSelected([]);
                }}
              >
                <option value="">Standard terminology</option>
                {WORKSPACE_TEMPLATE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {WORKSPACE_TEMPLATES[id].name}
                  </option>
                ))}
              </select>
              <p className="text-sm text-muted-foreground">
                {preview
                  ? [preview.members, ...Object.values(preview.modules)].join(' · ')
                  : 'Use the original Kitabu Yetu labels.'}
              </p>
              {canManage && (
                <p className="text-sm text-muted-foreground">
                  Templates change wording. Only ticked modules are added. Enabled modules stay on.
                </p>
              )}
              {canManage && suggested.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={save.isPending}
                  onClick={() => setSelected((previous) => Array.from(new Set([...previous, ...suggested])))}
                >
                  Select suggested modules
                </Button>
              )}
            </div>
          )}
          <fieldset className="grid gap-3 sm:grid-cols-2" disabled={save.isPending}>
            <legend className="mb-3 text-sm font-semibold">Group modules</legend>
            {WORKSPACE_MODULES.map((module) => {
              const enabled = !modules || modules.includes(module);
              return (
                <label key={module} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={!canManage || enabled}
                    checked={enabled || selected.includes(module)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((previous) =>
                        checked ? [...previous, module] : previous.filter((item) => item !== module),
                      );
                    }}
                  />
                  {preview?.modules[module] ?? WORKSPACE_LABELS[module]}
                </label>
              );
            })}
          </fieldset>
          {canManage && (modules || template) && (
            <Button disabled={(!selected.length && !changed) || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : changed ? 'Save workspace' : 'Enable selected modules'}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
