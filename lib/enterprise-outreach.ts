export const OUTREACH_SIGNATURE = [
  'Polycap A. Wanyonyi',
  'Kitabu Yetu | Enterprise Solutions',
  'Polycap A.W: 0717548646',
  'Kitabu Yetu Office: +254 182 625 807',
  'www.kitabuyetu.co.ke',
].join('\n');

export type OutreachDraft = {
  id: string;
  organization: string;
  email: string;
  source_url: string;
  source_checked_on: string;
  subject: string;
  body: string;
  status: 'draft' | 'pending_review' | 'approved';
  revision: number;
  submitted_by: string | null;
};
