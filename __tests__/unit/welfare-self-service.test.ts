import sharp from 'sharp';
import {
  claimImage,
  claimDocuments,
  attachDocument,
  revisePolicy,
  checkCard,
} from '@/lib/services/welfare-self-service';
import { receiptText } from '@/lib/welfare/statement';
const mockQuery = jest.fn();
jest.mock('@/lib/db', () => ({
  withTransaction: (_: unknown, fn: (client: unknown) => unknown) => fn({ query: mockQuery }),
  withDb: (_: unknown, fn: (client: unknown) => unknown) => fn({ query: mockQuery }),
}));
const ctx = { userId: 'member', groupId: 'group', role: 'member' };
beforeEach(() => mockQuery.mockReset());
it('re-encodes an uploaded image as a metadata-free JPEG', async () => {
  const buffer = await sharp({ create: { width: 50, height: 40, channels: 3, background: 'white' } })
    .withMetadata()
    .png()
    .toBuffer();
  const result = await claimImage(new File([new Uint8Array(buffer)], 'test.png'));
  const meta = await sharp(result).metadata();
  expect(meta.format).toBe('jpeg');
  expect(meta.exif).toBeUndefined();
});
it('rejects disguised content and oversized uploads', async () => {
  await expect(claimImage(new File(['<html>'], 'test.jpg', { type: 'image/jpeg' }))).rejects.toThrow('JPEG');
  await expect(claimImage(new File([new Uint8Array(2097153)], 'large.png'))).rejects.toThrow('2 MB');
});
it('checks current group and active member for QR verification', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  await expect(checkCard(ctx, 'card')).rejects.toThrow('Active membership');
  expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining("gm.status='active'"), ['group', 'card']);
});
it('rejects a stale edit without writing a revision', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  await expect(revisePolicy(ctx, 'scheme', 1, 'new')).rejects.toThrow('Reload');
  expect(mockQuery).toHaveBeenCalledTimes(1);
});
it('requires the owning active membership and an open claim before storing an image', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 'membership' }] }).mockResolvedValueOnce({ rows: [] });
  await expect(attachDocument(ctx, 'claim', Buffer.from('a'))).rejects.toThrow('Open claim');
  expect(mockQuery.mock.calls[1][1]).toEqual(['group', 'claim', 'member', 'membership']);
  expect(mockQuery).toHaveBeenCalledTimes(2);
});
it('uses session identity for private evidence reads', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  await expect(claimDocuments(ctx, 'claim', false, 'file')).rejects.toThrow('Document');
  expect(mockQuery.mock.calls[0][1]).toEqual(['group', 'claim', false, 'member', 'file']);
});
it('issues receipts only for confirmed contributions', () => {
  const row = {
    confirmed: true,
    id: 'entry',
    member_name: 'A\nB',
    amount: '100.50',
    created_at: '2026-06-01',
    mpesa_receipt_number: 'REF',
  };
  expect(receiptText('Fund', row)).toContain('A B\nAmount · KES 100.50');
  expect(() => receiptText('Fund', { ...row, confirmed: false })).toThrow('confirmed');
});
