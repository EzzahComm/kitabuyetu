import { DEPARTMENTS } from './departments';

export const OUTREACH_SENDER = {
  name: 'Kitabu Yetu Enterprise',
  address: DEPARTMENTS.enterprise.email,
} as const;

export const OUTREACH_SIGNATURE = [
  'Polycap A. Wanyonyi',
  'Kitabu Yetu | Enterprise Solutions',
  'Polycap A.W: 0717548646',
  'Kitabu Yetu Office: +254 182 625 807',
  'www.kitabuyetu.co.ke',
].join('\n');

export const OUTREACH_ELIGIBILITY = ['pending', 'eligible', 'ineligible'] as const;
export const OUTREACH_OPTOUT = 'To stop receiving outreach from Kitabu Yetu, reply with unsubscribe.';
export type OutreachEligibility = (typeof OUTREACH_ELIGIBILITY)[number];

export type OutreachDraft = {
  id: string;
  organization: string;
  email: string;
  source_url: string;
  source_checked_on: string;
  subject: string;
  body: string;
  status: 'draft' | 'pending_review' | 'approved';
  eligibility: OutreachEligibility;
  eligibility_reason: string | null;
  revision: number;
  submitted_by: string | null;
  delivery_enabled?: boolean;
  delivery_status?: 'queued' | 'sending' | 'sent' | 'blocked' | 'needs_attention' | null;
};

export type OutreachDraftSummary = Pick<
  OutreachDraft,
  'id' | 'organization' | 'email' | 'subject' | 'status' | 'eligibility' | 'revision' | 'submitted_by'
>;
