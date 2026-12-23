import { renderToStaticMarkup } from 'react-dom/server';
import { ReviewCard } from '@/components/ecosystem/opportunity-review';
import {
  deadlineFromEAT,
  isNairobiMidnight,
  noticeDeadline,
  noticeFields,
  screenNotice,
  sourceFields,
  type ReviewItem,
  type Source,
} from '@/lib/opportunity-review';

jest.mock('@/hooks/use-opportunity-review', () => ({ useReviewMutation: () => ({ isPending: false }) }));

const source: Source = {
  id: '1',
  version: 1,
  name: 'Community trust',
  kind: 'manual',
  enabled: true,
  permission_note: 'Approved',
  notice_base: 'https://trust.example/jobs',
  application_base: 'https://portal.example/trust/',
  endpoint: null,
};
const notice = {
  kind: 'job' as const,
  title: 'Field officer',
  issuer: 'Community trust',
  location: 'Nakuru',
  audience: 'Individuals',
  summary: 'Facilitate savings groups.',
  kenya_evidence: 'Applicants must be eligible to work in Kenya.',
  closes_at: '2099-04-01T14:00:00Z',
  notice_url: 'https://trust.example/jobs/1',
  application_url: 'https://portal.example/trust/1',
};
const row: ReviewItem = {
  ...notice,
  source_version: 1,
  current_source_version: 1,
  source_id: source.id,
  source_name: source.name,
  enabled: true,
  version: 1,
  id: '2',
  external_id: 'A1',
  status: 'pending_review',
  flags: [],
  history: [],
};
function card(fields: Partial<ReviewItem>) {
  return renderToStaticMarkup(<ReviewCard sources={[source]} item={{ ...row, ...fields }} />);
}

it('requires public HTTPS addresses and time zones and preserves identifiers when removing trackers', () => {
  for (const notice_url of [
    'http://trust.example/jobs/1',
    'https://private:secret@trust.example',
    'https://trust.example/jobs?api_key=example',
    'https://127.0.0.1',
    'javascript:alert(1)',
    'https://trust.example/jobs/%2fother',
  ]) {
    expect(noticeFields.safeParse({ ...notice, notice_url }).success).toBe(false);
  }
  expect(noticeFields.safeParse({ ...notice, closes_at: '2027-02-12T18:01' }).success).toBe(false);
  expect(
    noticeFields.parse({ ...notice, notice_url: notice.notice_url + '?utm_campaign=x&job=42#apply' }).notice_url,
  ).toBe(notice.notice_url + '?job=42');
});
it('requires an endpoint for feed sources', () => {
  const { id: _id, version: _version, ...config } = source;
  expect(sourceFields.safeParse({ ...config, kind: 'rss' }).success).toBe(false);
  expect(sourceFields.safeParse({ ...config, kind: 'api', endpoint: 'https://api.example/list' }).success).toBe(true);
});
it('distinguishes issuer paths on a shared portal and blocks payment or personal email requests', () => {
  expect(screenNotice(source, notice).state).toBe('pending_review');
  for (const overrides of [
    { application_url: 'https://portal.example/trust2/1' },
    { notice_url: 'https://trust.example.invalid/jobs/1' },
    { summary: 'Email jobs@gmail.com' },
    { summary: 'Pay through M-Pesa' },
  ]) {
    expect(screenNotice(source, { ...notice, ...overrides }).state).toBe('blocked');
  }
  expect(screenNotice(source, { ...notice, kenya_evidence: 'Kenyan applicants are not eligible.' }).state).toBe(
    'needs_evidence',
  );
  expect(screenNotice(source, { ...notice, kenya_evidence: 'East Africa' }).state).toBe('needs_evidence');
});
it('shows EAT and only offers confirmation for actionable records', () => {
  const html = card({});
  expect(html).toContain('17:00 EAT');
  expect(html).toContain('I verified');
  expect(html).toContain('>Approve<');
  for (const status of ['expired', 'blocked', 'needs_evidence', 'approved', 'rejected'] as const)
    expect(card({ status })).not.toContain('>Approve<');
  expect(card({ enabled: false })).not.toContain('>Approve<');
  expect(card({ current_source_version: 2 })).not.toContain('>Approve<');
});
it('shows unsafe links as text and renders evidence as plain text', () => {
  const html = card({
    status: 'blocked',
    application_url: 'https://other.example/pay',
    kenya_evidence: '<script>untrusted</script>',
  });
  expect(html).not.toContain('href="https://other.example/pay"');
  expect(html).toContain('&lt;script&gt;');
});

it('handles Nairobi datetime-local inputs with and without seconds', () => {
  expect(deadlineFromEAT('')).toBeNull();
  for (const time of ['2099-04-01T17:00', '2099-04-01T17:00:00']) {
    const parsed = noticeFields.parse({ ...notice, closes_at: deadlineFromEAT(time) });
    expect(Date.parse(parsed.closes_at!)).toBe(Date.parse(notice.closes_at));
  }
});

it('shows the issuer date without presenting the Nairobi retirement time as an issuer deadline', () => {
  const closes_at = new Date('2027-01-07T21:00:00Z');
  expect(isNairobiMidnight(closes_at)).toBe(true);
  expect(isNairobiMidnight('2027-01-08T01:59:00+03:00')).toBe(false);
  expect(noticeDeadline({ closes_at, deadline_date_only: true })).toBe('8 January 2027 (time unspecified)');
  expect(noticeDeadline({ closes_at })).toContain('EAT');
});
