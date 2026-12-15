import { z } from 'zod/v3';
import { WORKSPACE_TEMPLATE_IDS } from './workspace-templates';
import { WORKSPACE_MODULES } from './workspace';

export const WorkspaceModuleListSchema = z
  .array(z.enum(WORKSPACE_MODULES))
  .min(1, 'Choose at least one module.')
  .max(WORKSPACE_MODULES.length)
  .refine((modules) => new Set(modules).size === modules.length, 'Choose each module once.');

// Keep the original additive module list contract. Updating terminology alone
// never implicitly enables a module, even if the template recommends it.
export const WorkspaceUpdateSchema = z.union([
  WorkspaceModuleListSchema,
  z
    .object({
      templateId: z.enum(WORKSPACE_TEMPLATE_IDS).nullable(),
      additions: WorkspaceModuleListSchema.optional(),
    })
    .strict(),
]);
