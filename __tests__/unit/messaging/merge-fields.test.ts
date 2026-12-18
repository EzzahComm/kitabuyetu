import {
  campaignParameter,
  encodeParameter,
  decodeParameter,
  previewTemplate,
  resolveParameters,
} from '@/lib/communications/merge-fields';

it('preserves fixed text and displays explicit fields without guessing from names or braces', () => {
  const values = ['{{first_name}}', 'member:last_name', { field: 'full_name' } as const];
  expect(values.map(encodeParameter).map(decodeParameter)).toEqual(values);
  expect(previewTemplate('{{1}} / {{2}} / {{3}} / {{4}}', values)).toBe(
    '{{first_name}} / member:last_name / [Full name] / {{4}}',
  );
  expect(resolveParameters(values, { first_name: ' Amina ', last_name: ' Otieno ' })).toEqual([
    '{{first_name}}',
    'member:last_name',
    'Amina Otieno',
  ]);
});
it('rejects arbitrary lookups, extra keys and unsafe resolved values', () => {
  expect(campaignParameter.safeParse({ field: 'phone' }).success).toBe(false);
  expect(campaignParameter.safeParse({ field: 'first_name', memberId: 'other' }).success).toBe(false);
  expect(resolveParameters([{ field: 'first_name' }], { first_name: ' ', last_name: 'Person' })).toBeNull();
  expect(resolveParameters([{ field: 'last_name' }], { first_name: 'Test', last_name: 'a'.repeat(201) })).toBeNull();
});
