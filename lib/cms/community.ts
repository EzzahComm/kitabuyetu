import { cache } from 'react';
import { z } from 'zod/v3';
export const eventClock = cache(() => Date.now());

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const date = z.string().datetime({ offset: true });
const link = z
  .string()
  .url()
  .refine((value) => {
    const url = URL.parse(value);
    return url?.protocol === 'https:' && !url.username && !url.password;
  });
const photo = z.object({ asset: z.object({ _ref: z.string().regex(/^image-[a-zA-Z0-9]+-\d+x\d+-[a-z]+$/) }) });
export const EventSchema = z
  .object({
    slug,
    title: text,
    summary: text,
    organiser: text,
    venue: text,
    kind: text,
    startsAt: date,
    endsAt: date,
    visibleFrom: date,
    registrationClosesAt: date.nullish(),
    registrationUrl: link.nullish(),
    ticketPriceKes: z.number().int().positive().safe().nullish(),
    soldOut: z.boolean().nullish(),
    admission: text.nullish(),
    replayUrl: link.nullish(),
    status: z.enum(['Scheduled', 'Cancelled', 'Postponed']),
    highlights: text.nullish(),
    featured: z.boolean().nullish(),
    banner: photo.nullish(),
    gallery: z.array(photo.extend({ alt: text })).nullish(),
  })
  .refine((e) => Date.parse(e.startsAt) < Date.parse(e.endsAt));
export type CommunityEvent = z.infer<typeof EventSchema>;
export const ProductSchema = z
  .object({
    slug,
    title: text,
    category: text,
    description: text,
    photo,
    delivery: text,
    variants: z
      .array(
        z.object({
          label: text,
          priceKes: z.number().int().positive().safe(),
          checkoutUrl: link.nullish().catch(null),
          inStock: z.boolean(),
        }),
      )
      .min(1),
  })
  .refine((p) => new Set(p.variants.map((v) => v.label.toLowerCase())).size === p.variants.length);
export type Product = z.infer<typeof ProductSchema>;

export function eventState(e: CommunityEvent, now: number) {
  if (e.status !== 'Scheduled') return e.status;
  if (now >= Date.parse(e.endsAt)) return 'Past';
  return now >= Date.parse(e.startsAt) ? 'Ongoing' : 'Upcoming';
}
export function registrationDeadline(e: CommunityEvent) {
  return Math.min(Date.parse(e.endsAt), Date.parse(e.registrationClosesAt ?? e.startsAt));
}
export function registrationOpen(e: CommunityEvent, now: number) {
  return e.status === 'Scheduled' && !e.soldOut && !!e.registrationUrl && now < registrationDeadline(e);
}
export function eventGroups(events: CommunityEvent[], now: number) {
  const visible = events.filter((e) => Date.parse(e.visibleFrom) <= now);
  const current = visible
    .filter((e) => e.status === 'Scheduled' && now < Date.parse(e.endsAt))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const past = visible
    .filter((e) => eventState(e, now) === 'Past')
    .sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
  return {
    current,
    past,
    changes: visible.filter((e) => e.status !== 'Scheduled'),
    featured: current.find((e) => eventState(e, now) === 'Ongoing') ?? current.find((e) => e.featured) ?? current[0],
  };
}

export function productPrice(product: Product) {
  const available = product.variants.filter((v) => v.inStock);
  return available.length
    ? 'From KES ' + Math.min(...available.map((v) => v.priceKes)).toLocaleString('en-KE')
    : 'Sold out';
}
