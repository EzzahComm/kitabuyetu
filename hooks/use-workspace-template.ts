import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import type { WorkspaceTemplateState } from '@/lib/groups/workspace-templates';
import { useEntitlements } from './use-entitlements';

export const templateKey = (groupId?: string) => ['workspace-template', groupId] as const;

// A failed or disabled pilot must not block subscription, billing or legacy settings.
export function useWorkspaceTemplate() {
  const { user } = useAuth();
  const { has } = useEntitlements();
  const groupId = isTenantUser(user) ? user.groupId : undefined;
  const enabled = !!groupId && has('kitabu_yetu');
  const result = useQuery({
    queryKey: templateKey(groupId),
    enabled,
    queryFn: () => api.get<WorkspaceTemplateState>('/settings/workspace'),
    staleTime: 30_000,
    retry: false,
  });
  return enabled && !result.isError && result.data?.enabled ? result.data : undefined;
}
