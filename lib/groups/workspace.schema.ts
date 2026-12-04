import { z } from 'zod/v3';
import { WORKSPACE_MODULES } from './workspace';

export const WorkspaceModuleListSchema = z
  .array(z.enum(WORKSPACE_MODULES))
  .min(1, 'Choose at least one module.')
  .max(WORKSPACE_MODULES.length)
  .refine((modules) => new Set(modules).size === modules.length, 'Choose each module once.');
