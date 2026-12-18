import { changeRecipients, recipientLimit } from '@/lib/communications/recipients';

it('keeps selections from other pages when selecting and clearing search results', () => {
  const draft = ['one', 'two'];
  const next = changeRecipients(draft, ['three', 'four'], true);
  const search = changeRecipients(next, ['two', 'four', 'five'], true);
  expect(search).toEqual(['one', 'two', 'three', 'four', 'five']);
  expect(changeRecipients(search, ['two', 'four', 'five'], false)).toEqual(['one', 'three']);
  expect(draft).toEqual(['one', 'two']);
});
it('never partially adds a page that exceeds the campaign limit', () => {
  const almost = Array.from({ length: recipientLimit - 1 }, (_, i) => String(i));
  expect(changeRecipients(almost, ['new', 'extra'], true)).toEqual(almost);
  const full = changeRecipients(almost, ['0', 'new'], true);
  expect(full).toHaveLength(1000);
  expect(changeRecipients(full, ['extra'], true)).toEqual(full);
  expect(changeRecipients(full, ['new'], false)).toEqual(almost);
});
