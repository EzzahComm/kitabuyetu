import { IMPACT_MAX_VALUES } from './project-impact';

export const IMPACT_CSV_HEADER = [
  'indicator_code',
  'indicator_version',
  'period_start',
  'period_end',
  'value',
  'source_ref',
] as const;
/** Only the aggregate staging format is accepted. Unexpected columns (including
 * ID/name/contact data) fail closed. Empty value is intentionally null, not zero. */
export function impactRowsFromCsv(rows: string[][]) {
  if (!rows.length || JSON.stringify(rows[0]) !== JSON.stringify(IMPACT_CSV_HEADER))
    throw new Error('CSV must contain exactly: ' + IMPACT_CSV_HEADER.join(', '));
  if (rows.length < 2 || rows.length > IMPACT_MAX_VALUES + 1) throw new Error('CSV must contain 1–250 observations.');
  return rows.slice(1).map((r, i) => {
    if (r.length !== IMPACT_CSV_HEADER.length || !/^\d+$/.test(r[1]))
      throw new Error('Invalid column count or definition version on CSV row ' + (i + 2) + '.');
    return {
      indicatorCode: r[0].trim(),
      indicatorVersion: Number(r[1]),
      periodStart: r[2].trim(),
      periodEnd: r[3].trim(),
      value: r[4].trim() === '' ? null : r[4].trim(),
      sourceRef: r[5].trim(),
    };
  });
}
