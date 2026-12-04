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
import { billingKeys } from '@/hooks/use-billing';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/lib/utils';

export default function WorkspaceSettingsPage() {
  const { user } = useAuth();
  const { workspaceModules } = useEntitlements();
  return (
    <WorkspaceSettings
      key={isTenantUser(user) ? user.groupId : undefined}
      modules={workspaceModules}
      canManage={isTenantUser(user) && user.groupRole === 'chairperson'}
    />
  );
}

function WorkspaceSettings({ modules, canManage }: { modules: WorkspaceModules; canManage: boolean }) {
  const [selected, setSelected] = useState<WorkspaceModule[]>([]);
  const { toast } = useToast();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api.patch('/settings/workspace', selected),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: billingKeys.entitlements });
      setSelected([]);
      toast({ title: 'Workspace modules enabled' });
    },
    onError: (error) =>
      toast({ title: 'Could not enable modules', description: getErrorMessage(error), variant: 'destructive' }),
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
                  {WORKSPACE_LABELS[module]}
                </label>
              );
            })}
          </fieldset>
          {canManage && modules && (
            <Button disabled={!selected.length || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Enabling…' : 'Enable selected modules'}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
