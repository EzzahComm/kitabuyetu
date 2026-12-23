/**
 * Remove a migration's optional outer, standalone BEGIN/COMMIT envelope.
 * The caller owns the transaction so schema changes and the ledger entry
 * commit together. Preserve function bodies, comments and all inner SQL.
 */
export function migrationTransactionBody(sql: string): string {
  const start = /^((?:[ \t]*(?:--[^\r\n]*)?\r?\n)*)[ \t]*BEGIN;[ \t]*(?:\r?\n|$)/i;
  const end = /(?:^|\r?\n)[ \t]*COMMIT;[ \t]*(?:\r?\n[ \t]*)*$/i;
  const begins = start.test(sql);
  const commits = end.test(sql);
  if (begins !== commits) {
    throw new Error('Unpaired migration transaction wrapper; review the SQL before applying it.');
  }
  if (!begins) return sql;
  return sql.replace(start, '$1').replace(end, '\n');
}
