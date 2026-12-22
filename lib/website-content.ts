import { z } from 'zod/v3';
import defaults from './website-defaults.json';

export const websites = defaults;
export type Website = keyof typeof websites;
export type Copy = Record<string, string>;
export type WebsiteState = {
  hostname: string;
  revision: number;
  draft: Copy;
  published: Copy;
  hasPrevious: boolean;
  publishedAt: string | null;
};
export const changeSchema = z
  .object({
    site: z.enum(['subira', 'rotary']),
    action: z.enum(['save', 'publish', 'restore']),
    revision: z.number().int().nonnegative(),
    content: z.record(z.string()),
  })
  .strict()
  .superRefine(({ site, content }, ctx) => {
    const { fields, colors } = websites[site];
    for (const [key, value] of Object.entries(content)) {
      const field = Object.hasOwn(fields, key) ? fields[key as keyof typeof fields] : null;
      if (
        key === 'accent'
          ? !colors.includes(value)
          : key === 'notice'
            ? value.length > 240
            : !field || !value.trim() || value.length > field.limit
      ) {
        ctx.addIssue({ code: 'custom', message: 'Invalid website field', path: ['content', key] });
      }
    }
  });
