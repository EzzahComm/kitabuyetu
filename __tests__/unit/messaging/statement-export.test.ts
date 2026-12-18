import { collectStatement, type StatementPage } from '@/lib/communications/statement-export';

function page(id: string, next: string | null = null): StatementPage {
  return {
    walletId: 'wallet',
    ownerName: 'Example group',
    next,
    items: [
      {
        id,
        kind: 'credit',
        amount: '1234',
        tax: '0',
        available_after: '1234',
        reserved_after: '0',
        created_at: '2026-12-15T21:00:00Z',
      },
    ],
  };
}
const path = '/organization/communications/statement?before=101&from=2026-12-01&kind=credit';

it('starts from the first matching page and keeps the date and type through the final cursor', async () => {
  const read = jest
    .fn()
    .mockResolvedValueOnce(page('9007199254740993', '9007199254740993'))
    .mockResolvedValueOnce(page('9007199254740992'));
  const progress = jest.fn();
  const report = await collectStatement(path, 'wallet', read, new AbortController().signal, progress);
  const base = '/organization/communications/statement?from=2026-12-01&kind=credit';
  expect(read.mock.calls).toEqual([[base], [base + '&before=9007199254740993']]);
  expect(report.items.map((r) => r.id)).toEqual(['9007199254740993', '9007199254740992']);
  expect(report).toMatchObject({ ownerName: 'Example group', from: '2026-12-01', to: null, kind: 'credit' });
  expect(progress.mock.calls).toEqual([[1], [2]]);
});

it.each([
  ['wallet switch', { ...page('1'), walletId: 'other' }],
  ['repeated entry', page('2')],
  ['inconsistent cursor', page('1', '2')],
  ['missing entries', { ...page('1'), items: [] }],
] as const)('stops on %s instead of returning a partial document', async (_, second) => {
  const read = jest.fn().mockResolvedValueOnce(page('2', '2')).mockResolvedValueOnce(second);
  await expect(collectStatement(path, 'wallet', read, new AbortController().signal, jest.fn())).rejects.toThrow();
});

it('stops after the statement is closed during a request', async () => {
  const controller = new AbortController();
  const read = jest.fn(async () => {
    controller.abort();
    return page('2', '2');
  });
  await expect(collectStatement(path, 'wallet', read, controller.signal, jest.fn())).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(1);
});
