import { changeSchema, websites } from '@/lib/website-content';
const input = { action: 'publish', site: 'rotary', revision: 1 };
it('only accepts editable fields belonging to the selected website', () => {
  expect(
    changeSchema.safeParse({ ...input, content: { headline: 'Hello', notice: 'Meeting on Tuesday' } }).success,
  ).toBe(true);
  for (const content of [
    { mission: 'Other site' },
    { headline: '  ' },
    { notice: 'x'.repeat(241) },
    { accent: 'url(https://example.org)' },
    { script: 'no' },
  ]) {
    expect(changeSchema.safeParse({ ...input, content }).success).toBe(false);
  }
  expect(changeSchema.safeParse({ ...input, content: {}, organizationId: 'other' }).success).toBe(false);
});
it('accepts the original copy and palette of each public site', () => {
  for (const [site, def] of Object.entries(websites)) {
    const content = Object.fromEntries(Object.entries(def.fields).map(([k, f]) => [k, f.value]));
    expect(changeSchema.parse({ ...input, site, content: { ...content, accent: def.colors[0] } }).site).toBe(site);
  }
});
