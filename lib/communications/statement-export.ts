export type StatementRow = Record<string, string | null> & {
  id: string;
  kind: string;
  amount: string;
  tax: string;
  available_after: string;
  reserved_after: string;
  created_at: string;
};
export type StatementPage = {
  walletId: string;
  ownerName: string;
  items: StatementRow[];
  next: string | null;
};

// Start at the newest matching entry even when the screen is on an older page.
// Never combine results across a wallet switch or publish an incomplete export.
export async function collectStatement(
  path: string,
  walletId: string,
  read: (path: string) => Promise<StatementPage>,
  signal: AbortSignal,
  progress: (count: number) => void,
) {
  const [base, query] = path.split('?');
  const params = new URLSearchParams(query);
  params.delete('before');
  const items: StatementRow[] = [];
  let ownerName = '';
  for (;;) {
    signal.throwIfAborted();
    const page = await read(base + '?' + params);
    signal.throwIfAborted();
    if (!walletId || page.walletId !== walletId || !page.ownerName)
      throw new Error('Reload the wallet before exporting.');
    if (!items.length) ownerName = page.ownerName;
    if (!page.items.length) throw new Error('No matching transactions. Refresh the statement.');
    for (const row of page.items) {
      const last = items.at(-1);
      if (last && BigInt(row.id) >= BigInt(last.id)) throw new Error('Statement order changed. Refresh and retry.');
      items.push(row);
    }
    progress(items.length);
    if (page.next === null) break;
    if (page.next !== items.at(-1)?.id) throw new Error('Invalid statement cursor. Refresh and retry.');
    params.set('before', page.next);
  }
  return { ownerName, items, from: params.get('from'), to: params.get('to'), kind: params.get('kind') };
}
export type StatementReport = Awaited<ReturnType<typeof collectStatement>>;
