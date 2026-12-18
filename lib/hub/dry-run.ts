import { z } from 'zod';
import { HUB_KINDS, HUB_LIMITS, isHubHttpsUrl } from './policy';

const publishers = {
  reliefweb: 'reliefweb.int',
  'eu-funding': 'ec.europa.eu',
  'world-bank': 'documents.worldbank.org',
} as const;

const text = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine((value) => !value.includes('\0'));
const link = text(2048).refine(isHubHttpsUrl);
const timestamp = z.iso
  .datetime({ offset: true })
  .transform((value) => Date.parse(value))
  .pipe(z.number().finite());
const candidate = z.strictObject({
  source: z.enum(['reliefweb', 'eu-funding', 'world-bank']),
  external_id: text(300),
  kind: z.enum(HUB_KINDS),
  title: text(250),
  summary: text(600),
  publisher_name: text(200),
  original_url: link,
  application_url: link.nullish(),
  countries: z.array(text(100)).max(100).optional(),
  themes: z.array(text(100)).max(100).optional(),
  applicant_type: text(200).nullish(),
  source_published_at: timestamp.nullish(),
  deadline_at: timestamp.nullish(),
  rolling: z.boolean().default(false),
  event_starts_at: timestamp.nullish(),
  event_ends_at: timestamp.nullish(),
});

function checkDates(item: z.infer<typeof candidate>, now: number) {
  const { event_starts_at: start, event_ends_at: end, deadline_at: deadline } = item;
  const event = item.kind === 'event' || item.kind === 'webinar';
  if (event || start != null || end != null) {
    if (start == null || end == null || start >= end) return 'invalid event dates';
    if (end <= now) return 'event ended';
  }
  if (deadline != null && item.rolling) return 'rolling with deadline';
  if (deadline != null && deadline <= now) return 'deadline passed';
  if (!['news', 'research', 'toolkit'].includes(item.kind)) {
    if (!item.application_url) return 'missing application link';
    if (!event && deadline == null && !item.rolling) return 'missing deadline';
  }
}

/** Check a single normalized fixture batch in memory. Never contact a publisher or write records. */
export function checkHubBatch(input: unknown, now = Date.now()) {
  if (!Array.isArray(input) || input.length > HUB_LIMITS.maxCandidatesPerRun) {
    throw new Error(`Expected an array of at most ${HUB_LIMITS.maxCandidatesPerRun} candidates`);
  }
  const identities = new Set<string>();
  const urls = new Set<string>();
  const results = input.map((row, index) => {
    const parsed = candidate.safeParse(row);
    if (!parsed.success)
      return { index, issue: 'invalid fields', fields: parsed.error.issues.map((i) => i.path.join('.')) };
    const item = parsed.data;
    const url = new URL(item.original_url);
    if (url.hostname !== publishers[item.source]) return { index, issue: 'unexpected publisher host' };
    const issue = checkDates(item, now);
    if (issue) return { index, issue };

    // Keep query strings and fragments: portals can use them to identify distinct entries.
    const identity = item.source + ':' + item.external_id;
    if (identities.has(identity)) return { index, issue: 'duplicate source ID' };
    if (urls.has(url.href)) return { index, issue: 'duplicate canonical URL' };
    identities.add(identity);
    urls.add(url.href);
    return { index, issue: null };
  });
  return { received: input.length, eligibleForReview: urls.size, results };
}
