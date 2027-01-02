import { z } from 'zod';
import type { Site } from './enterprise-site';
import { ConflictError } from './utils/errors';

export const shopHost = 'safiainnerwheelclub.kitabuyetu.co.ke';
export const shopOwner = '6208ac8a-220b-4c0a-81c7-8926f09b1e36';
export const shopBase = 'https://' + shopHost;
export const photoBase = 'https://www.kitabuyetu.co.ke/api/public/enterprise-sites/' + shopHost + '/photos/';
export const requestSchema = z.strictObject({
  requestId: z.uuid(),
  contact: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/),
  notes: z.string().trim().max(800),
  channel: z.enum(['facebook', 'whatsapp', 'direct']),
  items: z
    .array(z.strictObject({ id: z.uuid(), quantity: z.number().int().min(1).max(9999), price: z.string().max(12) }))
    .min(1)
    .max(50)
    .refine((a) => new Set(a.map((x) => x.id)).size === a.length),
});
export type OrderItem = { id: string; name: string; price: string; quantity: number };
export type Order = {
  id: string;
  status: 'pending' | 'confirmed' | 'fulfilled' | 'cancelled';
  contact: string;
  notes: string;
  items: OrderItem[];
  channel: string;
  created_at: string;
  payment_key?: string;
  payment_state?: 'pending' | 'failed' | 'review' | 'paid';
  receipt?: string;
  paid_at?: string;
  settled_at?: string;
  journal_id?: string;
  total_due?: string;
  reference?: string;
};
export function quote(site: Site, items: z.infer<typeof requestSchema>['items']): OrderItem[] {
  return items.map(({ id, quantity, price }) => {
    const p = site.products?.find((x) => x.inventory?.id === id);
    if (!p?.available || !p.inventory || p.price !== price || p.inventory.stock < quantity)
      throw new ConflictError('Price or stock has changed. Refresh the shop and review your list.');
    return { id, quantity, name: p.name, price: p.price };
  });
}
export function adjust(site: Site, items: OrderItem[], restore: boolean): Site {
  const next = structuredClone(site);
  for (const item of items) {
    const p = next.products?.find((x) => x.inventory?.id === item.id);
    if (!p?.inventory || p.name !== item.name || (!restore && (!p.available || p.price !== item.price)))
      throw new ConflictError('Review the product in both draft and published catalogues.');
    p.inventory.stock += restore ? item.quantity : -item.quantity;
    if (p.inventory.stock < 0 || p.inventory.stock > 999999)
      throw new ConflictError('Insufficient stock or stock limit exceeded.');
  }
  return next;
}
