type HistoryRow = { version: string; name: string | null; statements: string[] | null };

// Migration 262 was recorded by the hosted migration runner with a different
// timestamp. Accept the alias only for the verified file and identical SQL.
export function recordedVersion(version: string, name: string, sql: string, rows: HistoryRow[]): string | null {
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.name !== name)
    throw new Error('Ambiguous migration history. Review the ledger before applying.');
  const alias =
    version === '20261223155400' && name === '262_vendor_phone_approval' && row.version === '20261228160810';
  if (row.version !== version && !alias) throw new Error('Migration name already recorded under another version.');
  const normalize = (text: string) => text.replaceAll('\r\n', '\n').trim();
  if (row.statements?.length !== 1 || normalize(row.statements[0]) !== normalize(sql))
    throw new Error('Recorded migration SQL differs or is unavailable. Review before applying.');
  return row.version;
}
