import { csvFilename, rowsToCsv } from './csv';

/** Export only the rows already displayed, treating text as spreadsheet data. */
export function downloadTable(name: string, rows: Record<string, string | number | null>[]) {
  if (!rows.length) return;
  const cells = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        const cell = typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : String(value ?? '');
        return [key, cell];
      }),
    ),
  );
  const csv = rowsToCsv(Object.keys(rows[0]), cells);
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = csvFilename(name);
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
