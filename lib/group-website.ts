import { z } from 'zod';
import { siteChange, type SiteState } from '@/lib/enterprise-site';

export const websiteRole = z.enum(['administrator', 'editor', 'store_manager', 'analyst']);
export const websiteSlug = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const websiteProvision = z.strictObject({
  slug: websiteSlug,
  enabled: z.boolean(),
  linkedUrl: z
    .url({ protocol: /^https$/ })
    .max(600)
    .refine((value) => !new URL(value).username && !new URL(value).password)
    .nullable(),
});
export const websiteOrder = z.strictObject({
  action: z.literal('order'),
  groupId: z.uuid(),
  reference: z.string().trim().min(1).max(40),
  item: z.string().trim().min(1).max(100),
  status: z.enum(['enquiry', 'confirmed', 'fulfilled', 'cancelled']),
});
export const groupWebsiteChange = z.union([
  siteChange,
  websiteOrder,
  z.strictObject({
    action: z.literal('staff'),
    groupId: z.uuid(),
    memberId: z.uuid(),
    role: websiteRole.nullable(),
  }),
]);
export type WebsiteRole = z.infer<typeof websiteRole>;
export type WebsiteOrder = z.infer<typeof websiteOrder>;
export type GroupWebsite = SiteState & {
  role: WebsiteRole;
  slug: string;
  linkedUrl: string | null;
  views: number;
  staff: { id: string; name: string; role: WebsiteRole | null }[];
  orders: Omit<WebsiteOrder, 'action' | 'groupId'>[];
};
