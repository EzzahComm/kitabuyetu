export const offices = [
  'President',
  'President-elect',
  'Vice President',
  'Secretary',
  'Treasurer',
  'Sergeant-at-Arms',
] as const;
export function clubDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(now);
}
export function rotaryYear(date = clubDate()) {
  return Number(date.slice(0, 4)) - (date.slice(5, 7) < '07' ? 1 : 0);
}
export type RotaryRecords = {
  profiles: {
    member_id: string;
    classification: string | null;
    induction_date: string | null;
    rotary_number: string | null;
    revision: number;
  }[];
  terms: { member_id: string; start_year: number; office: (typeof offices)[number]; name: string }[];
};
