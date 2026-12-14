import type { PoolClient } from 'pg';
import {
  workspaceTemplate,
  type WorkspaceTemplateId,
  type WorkspaceTemplateState,
} from '@/lib/groups/workspace-templates';
import { ForbiddenError } from '@/lib/utils/errors';
import { resolvePolicyDetailed, setPolicy } from './configuration.service';
import { isFeatureEnabled } from './feature-flags.service';

const DOMAIN = 'workspace';
const KEY = 'template';

export async function readWorkspaceTemplate(db: PoolClient, groupId: string): Promise<WorkspaceTemplateState> {
  const enabled = await isFeatureEnabled(db, 'workspace_templates', { groupId }, { missing: false });
  if (!enabled) return { enabled, templateId: null };

  // Pilot participation is explicit. A linked institution cannot choose a
  // group's terminology. Only use a group-scoped policy for this domain.
  const policy = await resolvePolicyDetailed<{ templateId?: WorkspaceTemplateId } | null>(
    db,
    DOMAIN,
    KEY,
    { groupId },
    null,
  );
  const id = policy.source === 'group' ? policy.value?.templateId : null;
  return { enabled, templateId: id && workspaceTemplate(id) ? id : null };
}

// Caller holds the group and active chairperson locks in the settings transaction.
export async function saveWorkspaceTemplate(
  db: PoolClient,
  groupId: string,
  actorId: string,
  templateId: WorkspaceTemplateId | null,
) {
  const current = await readWorkspaceTemplate(db, groupId);
  if (!current.enabled) throw new ForbiddenError('Workspace templates are unavailable for this group.');
  if (current.templateId !== templateId) {
    await setPolicy(db, DOMAIN, KEY, { groupId }, { templateId }, actorId);
  }
}
