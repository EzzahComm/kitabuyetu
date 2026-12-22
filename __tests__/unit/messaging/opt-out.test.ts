import { inbound } from '@/lib/communications/settlement';
import { isWhatsAppOptOut } from '@/lib/communications/opt-out';

const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({ withAdminDb: (fn: (db: unknown) => unknown) => fn({ query: mockQuery }) }));

const base = { id: 'wamid.test', from: '254712345678', type: 'text' };
it.each([
  { text: { body: ' STOP ' } },
  { text: { body: 'unsubscribe' } },
  { text: { body: ' Acha ' } },
  { type: 'button', button: { text: 'Stop' } },
  { type: 'interactive', interactive: { button_reply: { title: 'ACHA' } } },
])('revokes group consent once for %j', async (reply) => {
  const message = { ...base, ...reply };
  mockQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 1 });
  await inbound(message, 'sender');
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('sender_stop'), [base.from]);
  mockQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  await inbound(message, 'sender');
  expect(mockQuery).not.toHaveBeenCalledWith(expect.stringContaining('sender_stop'), expect.anything());
});
it.each([
  { text: { body: 'do not stop' } },
  { context: { text: { body: 'STOP' } } },
  { button: { text: 123 } },
  { interactive: { button_reply: { title: 'Continue' } } },
])('ignores unrelated or malformed replies %j', (reply) => {
  expect(isWhatsAppOptOut(reply)).toBe(false);
});

it.each([
  ['0712 345 678', true],
  ['712345678', true],
  ['+254712345678', true],
  ['0712345679', false],
  ['invalid', false],
] as const)('checks the current member number %s before linking a quoted reply', async (current_phone, linked) => {
  mockQuery
    .mockReset()
    .mockResolvedValueOnce({ rows: [{ current_phone, group_id: 'group', member_id: 'member' }] })
    .mockResolvedValue({ rowCount: 1 });
  await inbound({ ...base, context: { id: 'outbound' } }, 'sender');
  expect(mockQuery.mock.calls[0][1]).toEqual(['outbound', 'sender', base.from]);
  expect(mockQuery.mock.calls[1][1].slice(3, 5)).toEqual(linked ? ['group', 'member'] : [undefined, undefined]);
});
