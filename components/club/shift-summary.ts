export function shiftSummary(rows: readonly { minutes: number | null }[]) {
  let minutes = 0;
  let absent = 0;
  let pending = 0;
  for (const row of rows) {
    if (row.minutes === null) pending++;
    else if (row.minutes === 0) absent++;
    else minutes += row.minutes;
  }
  return { minutes, absent, pending, served: rows.length - absent - pending };
}
