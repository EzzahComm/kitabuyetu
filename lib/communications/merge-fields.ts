import { z } from 'zod/v3';

export const nameFields = ['first_name', 'last_name', 'full_name'] as const;
export const fieldLabels = { first_name: 'First name', last_name: 'Last name', full_name: 'Full name' };
const field = z.enum(nameFields);
const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n\t]+$/);
export const campaignParameter = z.union([text, z.object({ field }).strict()]);
export type CampaignParameter = z.infer<typeof campaignParameter>;

// Existing quotes and drafts use text[]. A leading tab cannot occur in a
// validated literal, so even a literal "{{first_name}}" remains unchanged.
const marker = '\tmember:';
export function encodeParameter(value: CampaignParameter) {
  return typeof value === 'string' ? value : marker + value.field;
}
export function decodeParameter(value: string): CampaignParameter {
  return value.startsWith(marker) ? { field: field.parse(value.slice(marker.length)) } : value;
}
export function resolveParameters(
  values: CampaignParameter[],
  member: { first_name: string | null; last_name: string | null },
): string[] | null {
  const result: string[] = [];
  for (const value of values) {
    if (typeof value === 'string') {
      result.push(value);
      continue;
    }
    const raw =
      value.field === 'full_name'
        ? [member.first_name?.trim(), member.last_name?.trim()].filter(Boolean).join(' ')
        : member[value.field];
    const name = text.safeParse(raw);
    if (!name.success) return null;
    result.push(name.data);
  }
  return result;
}
export function previewTemplate(body: string, values: CampaignParameter[]) {
  return body.replace(/{{(\d+)}}/g, (match, n) => {
    const value = values[Number(n) - 1];
    if (!value) return match;
    return typeof value === 'string' ? value : '[' + fieldLabels[value.field] + ']';
  });
}
