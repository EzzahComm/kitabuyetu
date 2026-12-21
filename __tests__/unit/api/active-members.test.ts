import { activeMemberOptions } from '@/lib/api/active-members';
import { api } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({ api: { get: jest.fn() } }));

test('member options include later pages without duplicating recipients', async () => {
  const get = jest.mocked(api.get);
  const items = Array.from({ length: 100 }, (_, id) => ({ id: String(id) }));
  get
    .mockResolvedValueOnce({ items, totalPages: 2 })
    .mockResolvedValueOnce({ items: [items[99], { id: '100' }], totalPages: 2 });
  const result = await activeMemberOptions();
  expect(get.mock.calls).toEqual([
    ['/members?status=active&limit=100&page=1'],
    ['/members?status=active&limit=100&page=2'],
  ]);
  expect(result.items).toEqual([...items, { id: '100' }]);
});

test('a failed page does not return a partial list', async () => {
  jest
    .mocked(api.get)
    .mockResolvedValueOnce({ items: [], totalPages: 2 })
    .mockRejectedValueOnce(new Error('Unavailable'));
  await expect(activeMemberOptions()).rejects.toThrow('Unavailable');
});
