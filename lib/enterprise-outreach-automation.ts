/** Deterministic, no-API-cost controls for the Enterprise Outreach pilot. */
export const OUTREACH_REPLY_INTENTS = [
  'interested',
  'question',
  'not_now',
  'unsubscribe',
  'out_of_office',
  'wrong_contact',
  'unclear',
] as const;

export type OutreachReplyIntent = (typeof OUTREACH_REPLY_INTENTS)[number];

const rules: Array<{ intent: OutreachReplyIntent; expressions: RegExp[] }> = [
  { intent: 'unsubscribe', expressions: [/unsubscribe/i, /remove me/i, /do not contact/i, /stop emailing/i] },
  { intent: 'out_of_office', expressions: [/out of office/i, /automatic reply/i, /away from/i, /on leave/i] },
  { intent: 'wrong_contact', expressions: [/wrong person/i, /wrong contact/i, /not responsible/i, /no longer with/i] },
  {
    intent: 'interested',
    expressions: [/interested/i, /sounds good/i, /let['’]?s talk/i, /book a demo/i, /schedule/i],
  },
  { intent: 'not_now', expressions: [/not now/i, /later this year/i, /next quarter/i, /busy at the moment/i] },
  {
    intent: 'question',
    expressions: [/how does/i, /how much/i, /pricing/i, /integrat/i, /can you explain/i, /more information/i],
  },
];

export function classifyOutreachReply(text: string): OutreachReplyIntent {
  const normalized = text.trim();
  if (!normalized) return 'unclear';
  for (const rule of rules) {
    if (rule.expressions.some((expression) => expression.test(normalized))) return rule.intent;
  }
  return 'unclear';
}

export function shouldStopOutreach(intent: OutreachReplyIntent): boolean {
  return intent === 'unsubscribe' || intent === 'wrong_contact';
}

export function requiresHumanApproval(intent: OutreachReplyIntent): boolean {
  return intent === 'question' || intent === 'unclear';
}

export function nextFollowUpDelayDays(intent: OutreachReplyIntent): number | null {
  if (intent === 'out_of_office') return 7;
  if (intent === 'not_now') return 30;
  if (intent === 'interested') return 0;
  return null;
}
