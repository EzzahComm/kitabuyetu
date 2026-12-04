'use client';

import { useState } from 'react';
import { Label } from '@/components/ui/label';
import {
  WORKSPACE_LABELS,
  WORKSPACE_MODULES,
  type WorkspaceModule,
  type WorkspaceModules,
} from '@/lib/groups/workspace';

const presets = {
  full: null,
  welfare: ['welfare'],
  loans: ['loans'],
  projects: ['projects'],
} satisfies Record<string, WorkspaceModules>;

type WorkspacePreset = keyof typeof presets | 'custom';

export function WorkspaceFields({
  value,
  onChange,
}: {
  value: WorkspaceModules;
  onChange: (modules: WorkspaceModules) => void;
}) {
  const [preset, setPreset] = useState<WorkspacePreset>(() => {
    if (!value) return 'full';
    if (value.length === 1 && (value[0] === 'welfare' || value[0] === 'loans' || value[0] === 'projects'))
      return value[0];
    return 'custom';
  });
  const [custom, setCustom] = useState<WorkspaceModule[]>(value ?? ['welfare']);

  return (
    <div className="space-y-2">
      <Label htmlFor="workspace-preset">What does your group need?</Label>
      <select
        id="workspace-preset"
        className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
        value={preset}
        onChange={(event) => {
          const next = event.target.value as WorkspacePreset;
          setPreset(next);
          onChange(next === 'custom' ? custom : presets[next]);
        }}
      >
        <option value="full">Full workspace</option>
        <option value="welfare">Welfare only</option>
        <option value="loans">Loans only</option>
        <option value="projects">Projects only</option>
        <option value="custom">Choose modules</option>
      </select>
      {preset === 'custom' && (
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Modules</legend>
          {WORKSPACE_MODULES.map((module) => (
            <label key={module} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={custom.includes(module)}
                onChange={(event) => {
                  const next = event.target.checked ? [...custom, module] : custom.filter((item) => item !== module);
                  setCustom(next);
                  onChange(next);
                }}
              />
              {WORKSPACE_LABELS[module]}
            </label>
          ))}
        </fieldset>
      )}
      <p className="text-xs text-muted-foreground">
        Members, group settings and essential financial tools come with every workspace.
      </p>
    </div>
  );
}
