import { whatsappService } from '@/lib/services/whatsapp.service';
import { SendWhatsAppMessageSchema } from '@/lib/validators/whatsapp.schema';
import { MemberQuerySchema } from '@/lib/validators/member.schema';

const mockQuery = jest.fn();
const mockSend = jest.fn();
const mockConfigured = jest.fn();
jest.mock('@/lib/db', () => ({
  withTransaction: (_ctx: unknown, fn: (client: unknown) => unknown) => fn({ query: mockQuery }),
}));
jest.mock('@/lib/integrations/whatsapp-client', () => ({
  sendText: (...args: unknown[]) => mockSend(...args),
  isWhatsAppConfigured: () => mockConfigured(),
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
  mockConfigured.mockReturnValue(true);
  await expect(whatsappService.send(ctx, { ...input, mode: 'live' })).rejects.toThrow();
  expect(mockQuery).toHaveBeenCalledWith(expect.stringMatching(/gm.group_id = \$1[\s\S]*gm.status = 'active'/), [
    ctx.groupId,
    input.memberId,
  ]);
  expect(mockSend).not.toHaveBeenCalled();
});
it('blocks a stale dry run after live activation', async () => {
  mockQuery.mockResolvedValueOnce(member);
  mockConfigured.mockReturnValue(true);
  await expect(whatsappService.send(ctx, input)).rejects.toThrow('Sending mode changed');
  expect(mockSend).not.toHaveBeenCalled();
  expect(mockQuery).toHaveBeenCalledTimes(1);
});
it('records a simulation without invoking the WhatsApp adapter', async () => {
  mockConfigured.mockReturnValue(false);
  mockQuery
    .mockResolvedValueOnce(member)
    .mockResolvedValueOnce({ rows: [{ id: 'log', status: 'dry_run' }] })
    .mockResolvedValueOnce({});
  await expect(whatsappService.send(ctx, input)).resolves.toMatchObject({ status: 'dry_run' });
  expect(mockQuery.mock.calls[1][1].slice(0, 5)).toEqual([
    ctx.groupId,
    input.memberId,
    '254712345678',
    input.body,
    'dry_run',
  ]);
  expect(mockSend).not.toHaveBeenCalled();
});
