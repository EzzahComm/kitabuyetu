import { remindWelfare } from '@/lib/services/welfare-reminders';
import { sendOnce } from '@/lib/services/reminder.service';
import { reserve, quote } from '@/lib/communications/quotes';

const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({ withAdminDb: (run: (db: unknown) => unknown) => run({ query: mockQuery }) }));
jest.mock('@/lib/services/feature-flags.service', () => ({ featureFlagsService: { assertEnabled: jest.fn() } }));
jest.mock('@/lib/services/reminder.service', () => ({ sendOnce: jest.fn() }));
jest.mock('@/lib/communications/quotes', () => ({ quote: jest.fn(), reserve: jest.fn() }));
const row = {
  actor: 'officer',
  role: 'chairperson',
  scheme: 'scheme',
  name: 'Medical',
  membership: 'membership',
  member_id: 'member',
  group_id: 'group',
  period: '2026-04-01',
  overdue: '150',
  phone: 'test',
  template: 'template',
};
beforeEach(() => {
  jest.clearAllMocks();
  mockQuery.mockReset();
});
it('sends a billed SMS only after claiming the membership and scheme period', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, channel: 'sms' }] }).mockResolvedValueOnce({ rowCount: 1 });
  await remindWelfare('job');
  expect(sendOnce).toHaveBeenCalledWith(
    expect.objectContaining({ billingMode: 'billed', referenceId: 'membership', reminderStage: 'scheme:2026-04-01' }),
  );
  expect(quote).not.toHaveBeenCalled();
});
it('skips a duplicate monthly claim', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, channel: 'sms' }] }).mockResolvedValueOnce({ rowCount: 0 });
  await remindWelfare('job');
  expect(sendOnce).not.toHaveBeenCalled();
});
it('reserves prepaid WhatsApp utility messages through the protected queue', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, channel: 'whatsapp' }] }).mockResolvedValueOnce({ rowCount: 1 });
  jest.mocked(quote).mockResolvedValueOnce({ category: 'utility', id: 'quote' } as Awaited<ReturnType<typeof quote>>);
  await remindWelfare('job');
  expect(reserve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'officer' }), {
    quoteId: 'quote',
  });
  expect(sendOnce).not.toHaveBeenCalled();
});
