import catalog from '@/docs/messaging/whatsapp-templates.json';

it('ships matching English and Kiswahili versions with valid numbered examples', () => {
  const names = new Set(catalog.map((t) => t.name));
  expect(names.size).toBe(31);
  for (const name of names) {
    const translations = catalog.filter((t) => t.name === name);
    expect(translations.map((t) => t.language).sort()).toEqual(['en', 'sw']);
    expect(new Set(translations.map((t) => t.category)).size).toBe(1);
    for (const translation of translations) {
      const [body] = translation.components;
      const count = 'example' in body ? body.example.body_text[0].length : 0;
      expect(body.text.match(/{{\d+}}/g) ?? []).toEqual(Array.from({ length: count }, (_, i) => '{{' + (i + 1) + '}}'));
      expect(body.text.length).toBeLessThanOrEqual(1024);
    }
  }
});
