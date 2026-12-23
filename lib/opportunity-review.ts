import { z } from 'zod';

const text = (limit: number) =>
  z
    .string()
    .trim()
    .max(limit)
    .refine((s) => !s.includes('\0'), 'Invalid text');
const required = (limit: number) => text(limit).refine(Boolean, 'This field is required');
const version = z.number().int().positive().max(2147483647);

// Phase 1 stores references only. The server never fetches a URL supplied by an editor.
const link = text(1500).transform((raw, ctx) => {
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !Array.from(url.searchParams.keys()).some((key) =>
        /^(api[_-]?key|token|access_token|password|secret|signature|x-amz-signature)$/i.test(key),
      ) &&
      /^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(url.hostname) &&
      !url.hostname.endsWith('.local') &&
      !/[\s\\]/.test(raw) &&
      !/%(?:2f|5c|25|2e)/i.test(url.pathname)
    ) {
      url.hash = '';
      return url.href;
    }
  } catch {
    /* handled below */
  }
  ctx.addIssue({
    code: 'custom',
    message: 'Enter an HTTPS address on a public domain without credentials, API keys or a custom port.',
  });
  return z.NEVER;
});
const base = link.refine((s) => !new URL(s).search, 'Use a domain and optional path without query parameters.');
const notice = link.transform((s) => {
  const url = new URL(s);
  for (const key of Array.from(url.searchParams.keys())) {
    if (/^(utm_.*|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
});
export const sourceFields = z
  .strictObject({
    name: required(120),
    kind: z.enum(['manual', 'rss', 'api']),
    endpoint: link.nullable(),
    notice_base: base,
    application_base: base,
    permission_note: text(600),
    enabled: z.boolean().default(false),
  })
  .refine((s) => s.kind === 'manual' || !!s.endpoint, 'RSS and API sources require a feed address.')
  .refine((s) => !s.enabled || !!s.permission_note, 'Record the permission to use this source before enabling it.');
export const sourceWrite = z.strictObject({
  source: sourceFields,
  current: z.strictObject({ id: z.uuid(), version }).optional(),
});
// datetime-local omits the seconds for most times and carries no zone.
export function deadlineFromEAT(time: string) {
  if (!time) return null;
  return (time.length === 16 ? time + ':00' : time) + '+03:00';
}

export const noticeFields = z.strictObject({
  kind: z.enum(['grant', 'job']),
  title: required(200),
  issuer: required(160),
  notice_url: notice,
  application_url: link.nullable(),
  location: text(160),
  audience: text(240),
  summary: text(1500),
  kenya_evidence: text(800),
  closes_at: z.iso.datetime({ offset: true }).nullable(),
});
const identity = { id: z.uuid(), version, source_version: version };
export const reviewWrite = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('stage'),
    source_id: z.uuid(),
    source_version: version,
    external_id: required(180),
    notice: noticeFields,
  }),
  z.strictObject({ action: z.literal('revise'), ...identity, notice: noticeFields }),
  z.strictObject({
    action: z.literal('approve'),
    ...identity,
    verified: z.literal(true),
    publication: z
      .strictObject({
        permissionConfirmed: z.literal(true),
        dateOnly: z.boolean().optional(),
        department: required(100).optional(),
        employmentType: z.enum(['full-time', 'part-time', 'contract', 'internship']).optional(),
      })
      .optional(),
  }),
  z.strictObject({ action: z.enum(['reject', 'reopen']), ...identity, reason: required(600) }),
]);

export const queueStates = ['pending_review', 'needs_evidence', 'blocked', 'approved', 'rejected', 'expired'] as const;
export const queueQuery = z.strictObject({
  status: z.enum(['all', ...queueStates]).default('all'),
  source: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: text(100).default(''),
});
export type SourceWrite = z.infer<typeof sourceWrite>;
export type Source = z.infer<typeof sourceFields> & { id: string; version: number };
export type ReviewWrite = z.infer<typeof reviewWrite>;
export type Notice = z.infer<typeof noticeFields>;
export type ReviewStatus = (typeof queueStates)[number];
export type ReviewItem = Notice & {
  id: string;
  version: number;
  external_id: string;
  source_id: string;
  source_name: string;
  current_source_version: number;
  source_version: number;
  enabled: boolean;
  status: ReviewStatus;
  flags: string[];
  published?: boolean;
  history: { actor: string; action: string; reason: string; created_at: string }[];
};
export type ReviewPage = { items: ReviewItem[]; hasMore: boolean };

export function matchesBase(link: string, base: string) {
  const candidate = new URL(link);
  const approved = new URL(base);
  const prefix = approved.pathname.replace(/\/+$/, '');
  return (
    candidate.origin === approved.origin &&
    !candidate.username &&
    !candidate.password &&
    (candidate.pathname === prefix || candidate.pathname.startsWith(prefix + '/'))
  );
}
export function greenhouseForm(
  source: Pick<Source, 'endpoint' | 'kind'>,
  notice: Pick<Notice, 'kind' | 'application_url' | 'notice_url'>,
) {
  if (
    source.kind !== 'api' ||
    notice.kind !== 'job' ||
    !notice.application_url ||
    notice.notice_url !== notice.application_url
  )
    return null;
  const board = /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/([a-z0-9_-]+)\/jobs$/i.exec(
    source.endpoint ?? '',
  )?.[1];
  if (!board) return null;
  const url = notice.application_url;
  const id =
    board === 'oneacrefund'
      ? /^https:\/\/oneacrefund\.org\/vacancies\/\?gh_jid=(\d+)$/.exec(url)?.[1]
      : new RegExp('^https://job-boards\\.greenhouse\\.io/' + board + '/jobs/([0-9]+)$').exec(url)?.[1];
  if (!id) return null;
  return {
    id,
    api: source.endpoint + '/' + id + '?questions=true',
    embed: 'https://job-boards.greenhouse.io/embed/job_app?for=' + board + '&token=' + id,
  };
}

export function screenNotice(source: Source, notice: Notice) {
  const blocked: string[] = [],
    missing: string[] = [];
  if (!matchesBase(notice.notice_url, source.notice_base))
    blocked.push('Original notice is outside the approved source path.');
  if (notice.application_url && !matchesBase(notice.application_url, source.application_base))
    blocked.push('Application link is outside the approved portal path.');
  const content = [
    notice.title,
    notice.issuer,
    notice.audience,
    notice.summary,
    notice.location,
    notice.kenya_evidence,
    notice.notice_url,
    notice.application_url,
  ].join(' ');
  if (/@(?:gmail|yahoo|outlook|hotmail)\./i.test(content))
    blocked.push('Personal email address. Verify the official contact.');
  if (/\b(?:m[ -]?pesa|paybill|(?:processing|application|registration) fee|pay to apply|send money)\b/i.test(content))
    blocked.push('Possible fee or payment request. Check the original wording.');
  if (!notice.application_url) missing.push('Add the official application link.');
  if (!notice.closes_at && !greenhouseForm(source, notice)) missing.push('Confirm the closing date and time.');
  if (!notice.location || !notice.audience || !notice.summary)
    missing.push('Complete the location, eligible applicants and summary.');
  if (
    !/\bkenya(?:ns?)?\b/i.test(notice.kenya_evidence) ||
    /\b(ineligible|excluded|not eligible|cannot apply|not permitted|may not apply|not open to)\b/i.test(
      notice.kenya_evidence,
    )
  )
    missing.push('Record why Kenya-based applicants qualify. Project location alone is insufficient.');
  return {
    state: blocked.length ? 'blocked' : missing.length ? 'needs_evidence' : 'pending_review',
    flags: [...blocked, ...missing],
  };
}

export function noticeDate(date: Date) {
  return (
    new Date(date).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' }) +
    ' EAT'
  );
}

export function isNairobiMidnight(value: Date | string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().endsWith('T21:00:00.000Z');
}

export function noticeDeadline(item: { closes_at: Date | null; deadline_date_only?: boolean }) {
  if (!item.closes_at) return 'Closing date not specified';
  if (!item.deadline_date_only) return noticeDate(item.closes_at);
  return (
    new Date(item.closes_at).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'Africa/Nairobi' }) +
    ' (time unspecified)'
  );
}
