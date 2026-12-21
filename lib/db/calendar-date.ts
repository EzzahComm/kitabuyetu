// pg decodes DATE at local midnight. Preserve its calendar day when JSON serializes
// the response in UTC. Actual timestamps such as disbursed_at already represent instants.
export function calendarDate(date: Date): Date {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}
