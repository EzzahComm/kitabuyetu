import { z } from 'zod';
const link = z
  .string()
  .trim()
  .max(600)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return /^https:\/\//i.test(value) && url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Use a public HTTPS link without credentials.');
const event = z
  .strictObject({
    title: z.string().trim().min(1).max(90),
    kind: z.enum(['Event', 'Webinar']),
    venue: z.string().trim().max(80),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    action: z.enum(['Register', 'Get tickets']),
    url: link,
    replay: link,
  })
  .refine((e) => Date.parse(e.end) > Date.parse(e.start), 'End must follow start.');
const product = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(160),
  price: z
    .string()
    .trim()
    .regex(/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/, 'Enter a KES amount with up to two decimal places.'),
  available: z.boolean(),
  photo: link,
  inventory: z.strictObject({ id: z.uuid(), stock: z.number().int().min(0).max(999999) }).optional(),
});
export type Product = z.infer<typeof product>;
export const siteSchema = z.strictObject({
  headline: z.string().trim().min(1).max(90),
  intro: z.string().trim().max(200),
  layout: z.enum(['cards', 'list']),
  campaign: z
    .string()
    .trim()
    .max(120)
    .regex(/^[a-zA-Z0-9_-]*$/),
  products: z
    .array(product)
    .max(50)
    .refine((items) => {
      const ids = items.flatMap((p) => (p.inventory ? [p.inventory.id] : []));
      return new Set(ids).size === ids.length;
    }, 'Each inventory item must have its own ID.')
    .optional(),
  whatsapp: z
    .string()
    .trim()
    .regex(/^(\+[1-9]\d{7,14})?$/, 'Enter an international number, e.g. +254712345678.')
    .optional(),
  events: z.array(event).max(30),
});
export type Site = z.infer<typeof siteSchema>;
export type SiteState = {
  organizationId: string;
  revision: number;
  draft: Site | null;
  live: boolean;
  published: Site | null;
  changed: boolean;
  updatedAt: string | null;
};
const version = { organizationId: z.uuid(), revision: z.number().int().nonnegative() };
export const siteChange = z.discriminatedUnion('action', [
  z.strictObject({ ...version, action: z.literal('unpublish') }),
  z.strictObject({ ...version, action: z.enum(['save', 'publish']), site: siteSchema }),
]);

export function schedule(events: Site['events'], now: number) {
  const ordered = [...events].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return {
    upcoming: ordered.filter((e) => Date.parse(e.end) > now),
    past: ordered.filter((e) => Date.parse(e.end) <= now).reverse(),
  };
}
