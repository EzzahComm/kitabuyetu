'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { useEntitlements } from '@/hooks/use-entitlements';
import { canUseWorkspacePage } from '@/lib/groups/workspace';
import type { controls } from '@/lib/communications/controls';
import { Panel, Feedback, useCommand, type Command } from './common';

type Prefs = {
  flags: ReturnType<typeof controls>;
  canView: boolean;
  canSend: boolean;
  canBudget: boolean;
  consents: { category: string; allowed: boolean }[];
};

export function usePreferences(scope: string, enabled: boolean) {
  return useQuery({
    queryKey: ['communications', scope, 'preferences'],
    queryFn: () => api.get<Prefs>('/communications/preferences'),
    enabled,
    retry: false,
  });
}

export function MemberWhatsAppPreferences() {
  const { user } = useAuth();
  const access = useEntitlements();
  const scope = isTenantUser(user) ? user.id + ':' + user.groupId : '';
  const enabled =
    !!scope && access.has('kitabu_yetu') && canUseWorkspacePage(access.workspaceModules, '/communications');
  const prefs = usePreferences(scope, enabled);
  const command = useCommand(scope, '/communications', false);
  if (!enabled) return null;
  if (prefs.error)
    return (
      <p role="alert">
        Could not load WhatsApp preferences.{' '}
        <button type="button" className="underline" onClick={() => void prefs.refetch()}>
          Retry
        </button>
      </p>
    );
  if (!prefs.data) return null;
  return (
    <>
      <WhatsAppPreferences p={prefs.data} command={command} />
      <Feedback command={command} />
    </>
  );
}

export function WhatsAppPreferences({ p, command }: { p: Prefs; command: Command }) {
  return (
    <Panel title="My WhatsApp preferences">
      <p>
        Choose which WhatsApp messages this group may send to your registered number. You can withdraw consent at any
        time. SMS preferences are separate.
      </p>
      {!p.flags.dispatch && (
        <p className="text-muted-foreground">Group campaigns are paused. You can still change your preferences.</p>
      )}
      {['utility', 'marketing', 'authentication'].map((category) => (
        <label className="flex items-center gap-2" key={category}>
          <input
            type="checkbox"
            disabled={command.isPending}
            checked={!!p.consents.find((c) => c.category === category)?.allowed}
            onChange={(e) => command.mutate({ action: 'preferences', body: { category, allowed: e.target.checked } })}
          />
          {category === 'utility'
            ? 'Service updates and reminders'
            : category === 'marketing'
              ? 'Marketing and offers'
              : 'Verification codes'}
        </label>
      ))}
    </Panel>
  );
}
