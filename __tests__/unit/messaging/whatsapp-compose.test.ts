import { whatsappService } from '@/lib/services/whatsapp.service';
import { SendWhatsAppMessageSchema } from '@/lib/validators/whatsapp.schema';
import { MemberQuerySchema } from '@/lib/validators/member.schema';

const mockQuery = jest.fn();
const mockSend = jest.fn();
jest.mock('@/lib/db', () => ({
  withTransaction: (_ctx: unknown, fn: (client: unknown) => unknown) => fn({ query: mockQuery }),
}));
jest.mock('@/lib/integrations/whatsapp-client', () => ({
  sendText: (...args: unknown[]) => mockSend(...args),
}));

const ctx = { groupId: 'current', userId: 'officer', role: 'secretary' };
const input = { memberId: '4cc612e5-56ea-418d-8742-72c987f7dfaa', body: 'Meeting at 10', mode: 'dry_run' as const };
const member = { rows: [{ id: input.memberId, phone: '0712345678' }] };
beforeEach(() => {
  jest.resetAllMocks();
});

it('accepts later member pages within the API limit', () => {
  expect(MemberQuerySchema.parse({ status: 'active', limit: '100', page: '2' })).toMatchObject({ page: 2, limit: 100 });
});
it('rejects raw recipients, blank messages and old clients without an explicit mode', () => {
  for (const override of [{ toPhone: '0712345678' }, { memberId: undefined }, { body: '   ' }, { mode: undefined }]) {
    expect(SendWhatsAppMessageSchema.safeParse({ ...input, ...override }).success).toBe(false);
  }
});
it('checks active membership in the selected group before sending', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  await expect(whatsappService.send(ctx, input)).rejects.toThrow();
  expect(mockQuery).toHaveBeenCalledWith(expect.stringMatching(/gm.group_id = \$1[\s\S]*gm.status = 'active'/), [
    ctx.groupId,
    input.memberId,
  ]);
  expect(mockSend).not.toHaveBeenCalled();
});
it('rejects direct live requests before opening a transaction', async () => {
  await expect(whatsappService.send(ctx, { ...input, mode: 'live' })).rejects.toThrow('Communications');
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockQuery).not.toHaveBeenCalled();
});
it('records a simulation without invoking the WhatsApp adapter', async () => {
  mockQuery
    .mockResolvedValueOnce(member)
    .mockResolvedValueOnce({ rows: [{ id: 'log', status: 'dry_run' }] })
    .mockResolvedValueOnce({});
  await expect(whatsappService.send(ctx, input)).resolves.toMatchObject({ status: 'dry_run' });
  expect(mockQuery.mock.calls[1][1].slice(0, 4)).toEqual([ctx.groupId, input.memberId, '254712345678', input.body]);
  expect(mockSend).not.toHaveBeenCalled();
});
