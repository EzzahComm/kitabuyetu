import { z } from 'zod/v3';
export const updateAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('announce'), id: z.string().uuid(), body: z.string().trim().min(3).max(600) }).strict(),
  z.object({ action: z.literal('window'), hours: z.number().int().min(1).max(720) }).strict(),
]);
export type UpdateAction = z.infer<typeof updateAction>;
export type Updates = {
  items: { id: string; body: string; created_at: string; is_read: boolean; reference_type: string }[];
  unread: number;
  more: boolean;
  review: null | {
    hours: number;
    total: number;
    claims: { id: string; scheme: string; name: string; wait: number; status: string }[];
  };
};
export function noticeText(item: Updates['items'][number], sw: boolean) {
  if (item.reference_type === 'welfare:announcement') return item.body;
  return item.body.split('\n')[sw ? 1 : 0] || item.body;
}
const words: Record<string, string> = {
  funeral: 'Mazishi',
  hospital: 'Hospitali',
  emergency: 'Dharura',
  education: 'Elimu',
  maternity: 'Uzazi',
  bereavement: 'Msiba',
  disability: 'Ulemavu',
  other: 'Nyingine',
  low: 'Chini',
  normal: 'Kawaida',
  high: 'Juu',
  urgent: 'Haraka',
  all: 'Yote',
  pending: 'Yanasubiri',
  under_review: 'Yanayokaguliwa',
  approved: 'Yaliyoidhinishwa',
  disbursed: 'Yaliyolipwa',
  rejected: 'Yaliyokataliwa',
};
export function label(value: string, sw: boolean) {
  return sw && Object.hasOwn(words, value) ? words[value] : value.replaceAll('_', ' ');
}
