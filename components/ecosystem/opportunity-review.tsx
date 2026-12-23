'use client';

import { useState } from 'react';
import { BriefcaseBusiness, HandCoins, ExternalLink } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { useSources, useQueue, useReviewMutation } from '@/hooks/use-opportunity-review';
import {
  isNairobiMidnight,
  matchesBase,
  queueStates,
  type ReviewItem,
  type Source,
  type ReviewStatus,
} from '@/lib/opportunity-review';
import { NoticeEditor, SourceEditor } from './opportunity-editors';

const labels: Record<ReviewStatus, string> = {
  pending_review: 'For review',
  needs_evidence: 'Needs evidence',
  blocked: 'Blocked',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
};
const period = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
});
const displayTime = (value: string) => period.format(new Date(value)) + ' EAT';

export function OpportunityReview({ tab }: { tab: 'sources' | 'imports' }) {
  const sources = useSources();
  if (sources.isError)
    return (
      <p role="alert">
        Could not load sources.{' '}
        <Button variant="outline" onClick={() => sources.refetch()}>
          Retry
        </Button>
      </p>
    );
  if (!sources.data) return <p role="status">Loading sources…</p>;
  if (tab === 'imports') return <Queue sources={sources.data} />;
  return (
    <section className="space-y-4">
      <PageHeader
        title="Opportunity sources"
        description="Register official notice and application addresses. Feed details are saved for later use. Collection is manual."
        actions={<SourceEditor />}
      />
      {!sources.data.length && (
        <Card className="p-8 text-center text-sm">
          Add your first source and record its permissions before enabling intake.
        </Card>
      )}
      {sources.data.map((s) => (
        <Card key={s.id} className="flex flex-wrap items-start justify-between gap-4 p-5">
          <div className="min-w-0 flex-1 space-y-2 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{s.name}</h2>
              <Badge variant={s.enabled ? 'success' : 'slate'}>{s.enabled ? 'Enabled' : 'Paused'}</Badge>
              <Badge variant="outline">{s.kind.toUpperCase()}</Badge>
            </div>
            <p>Notices · {s.notice_base}</p>
            <p>Applications · {s.application_base}</p>
            {s.endpoint && <p>Feed · {s.endpoint}</p>}
            <p className="text-muted-foreground">{s.permission_note || 'Permission pending'}</p>
          </div>
          <SourceEditor key={s.version} source={s} />
        </Card>
      ))}
    </section>
  );
}

function Queue({ sources }: { sources: Source[] }) {
  const [filters, set] = useState({ page: 1, status: 'all', search: '', source: '' });
  const query = useQueue(filters);
  const select = 'h-10 rounded-md border border-input bg-background px-3 text-sm';
  return (
    <section className="space-y-4">
      <PageHeader
        title="Opportunity review"
        description="Review external grants and jobs. Approval is private by default. Reopen a published listing to withdraw it."
        actions={<NoticeEditor sources={sources} />}
      />
      {!sources.some((s) => s.enabled) && (
        <p className="rounded-md bg-muted p-4 text-sm">Open Sources and enable a permitted source to add listings.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <Input
          type="search"
          value={filters.search}
          aria-label="Search listings"
          placeholder="Title, issuer, reference or location"
          maxLength={100}
          onChange={(e) => set({ ...filters, page: 1, search: e.target.value })}
        />
        <select
          className={select}
          aria-label="Review status"
          value={filters.status}
          onChange={(e) => set({ ...filters, page: 1, status: e.target.value })}
        >
          <option value="all">All statuses</option>
          {queueStates.map((name) => (
            <option key={name} value={name}>
              {labels[name]}
            </option>
          ))}
        </select>
        <select
          className={select + ' min-w-0 max-w-64'}
          aria-label="Filter by source"
          value={filters.source}
          onChange={(e) => set({ ...filters, page: 1, source: e.target.value })}
        >
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {query.isError ? (
        <p role="alert">
          Could not load listings.{' '}
          <Button variant="outline" onClick={() => query.refetch()}>
            Retry
          </Button>
        </p>
      ) : !query.data ? (
        <p role="status">Loading listings…</p>
      ) : !query.data.items.length ? (
        <Card className="p-8 text-center text-sm">No listings in this view.</Card>
      ) : (
        query.data.items.map((item) => (
          <ReviewCard
            key={item.id + ':' + item.version + ':' + item.current_source_version}
            item={item}
            sources={sources}
          />
        ))
      )}
      {(filters.page > 1 || query.data?.hasMore) && (
        <nav aria-label="Queue pages" className="flex items-center justify-between text-sm">
          <Button
            variant="outline"
            disabled={filters.page === 1}
            onClick={() => set({ ...filters, page: filters.page - 1 })}
          >
            Previous
          </Button>
          Page {filters.page}
          <Button
            variant="outline"
            disabled={!query.data?.hasMore}
            onClick={() => set({ ...filters, page: filters.page + 1 })}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

function Reference({ address, base }: { address: string | null; base?: string }) {
  if (!address) return <>Missing</>;
  if (!base || !matchesBase(address, base)) return <span className="text-destructive">{address}</span>;
  return (
    <a className="text-primary underline" href={address} target="_blank" rel="noopener noreferrer">
      {address} <ExternalLink className="inline size-3" aria-hidden />
    </a>
  );
}

export function ReviewCard({ item, sources }: { item: ReviewItem; sources: Source[] }) {
  const save = useReviewMutation();
  const [checked, check] = useState(false);
  const [dateOnly, setDateOnly] = useState(false);
  const [publish, setPublish] = useState(false);
  const [department, setDepartment] = useState('');
  const [employmentType, setEmploymentType] = useState<'' | 'full-time' | 'part-time' | 'contract' | 'internship'>('');
  const [reason, setReason] = useState('');
  const source = sources.find((s) => s.id === item.source_id);
  const current = source?.version === item.current_source_version;
  const identity = { id: item.id, version: item.version, source_version: item.current_source_version };
  const completed = item.status === 'approved' || item.status === 'rejected';
  const Icon = item.kind === 'job' ? BriefcaseBusiness : HandCoins;
  const flags = [...item.flags];
  if (!item.enabled) flags.push('This source is paused.');
  else if (!current) flags.push('Refresh to load the latest source settings.');
  else if (item.source_version !== item.current_source_version)
    flags.push('Source settings changed. Edit and recheck this listing.');
  const canApprove = item.status === 'pending_review' && !flags.length;
  return (
    <Card className="p-5 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <Icon className="size-4" aria-hidden />
        <span className="capitalize">{item.kind}</span>
        <Badge
          variant={
            item.status === 'approved'
              ? 'success'
              : item.status === 'blocked'
                ? 'error'
                : item.status === 'needs_evidence'
                  ? 'warning'
                  : 'secondary'
          }
        >
          {item.published ? 'Published' : labels[item.status]}
        </Badge>
        <span className="text-muted-foreground">
          {item.source_name} · {item.external_id}
        </span>
      </div>
      <h2 className="mt-2 text-lg font-semibold">{item.title}</h2>
      <p className="text-muted-foreground">
        {[
          item.issuer,
          item.location,
          item.closes_at ? 'Deadline ' + displayTime(item.closes_at) : 'Closing date not specified',
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {flags.length > 0 && (
        <ul className="mt-3 list-disc rounded-md bg-muted py-2 pl-7 pr-3">
          {flags.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer font-medium text-primary">Review details and history</summary>
        <div className="mt-4 space-y-4">
          <p>{item.summary || 'Summary pending'}</p>
          <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-[auto_1fr]">
            <dt className="font-medium">Who can apply</dt>
            <dd>{item.audience || 'Unknown'}</dd>
            <dt className="font-medium">Kenya eligibility</dt>
            <dd>{item.kenya_evidence || 'Evidence missing'}</dd>
            <dt className="font-medium">Original notice</dt>
            <dd>
              <Reference address={item.notice_url} base={current ? source?.notice_base : undefined} />
            </dd>
            <dt className="font-medium">Apply through</dt>
            <dd>
              <Reference address={item.application_url} base={current ? source?.application_base : undefined} />
            </dd>
            <dt className="font-medium">Source permission</dt>
            <dd>{source?.permission_note || 'Pending'}</dd>
          </dl>
          <ol className="space-y-1 border-l-2 pl-3 text-xs text-muted-foreground">
            {item.history.map((h, i) => (
              <li key={i}>
                {displayTime(h.created_at)} · {h.actor || 'Former administrator'} · {h.action}
                {h.reason ? ' — ' + h.reason : ''}
              </li>
            ))}
          </ol>
          {canApprove && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => check(e.target.checked)} />I
              verified the issuer, applicant eligibility in Kenya,{' '}
              {item.closes_at
                ? 'deadline and application destination'
                : 'absence of a closing date and active application form'}{' '}
              against the original notice.
            </label>
          )}
          {canApprove && (
            <>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
                Publish on the {item.kind === 'job' ? 'jobs board' : 'Opportunities hub'}. I confirmed permission for
                public reuse and checked the public text and links.
              </label>
              {publish && item.closes_at && isNairobiMidnight(item.closes_at) && (
                <label className="flex gap-2">
                  <input type="checkbox" checked={dateOnly} onChange={(e) => setDateOnly(e.target.checked)} />
                  The issuer gives a date only. Show “time unspecified” and remove the notice at the start of that day
                  in Nairobi.
                </label>
              )}
              {publish && item.kind === 'job' && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Department (optional)"
                    maxLength={100}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                  />
                  <label>
                    Employment type
                    <select
                      className="block w-full border p-2"
                      value={employmentType}
                      onChange={(e) => setEmploymentType(e.target.value as typeof employmentType)}
                    >
                      <option value="">Not specified</option>
                      <option value="full-time">Full-time</option>
                      <option value="part-time">Part-time</option>
                      <option value="contract">Contract</option>
                      <option value="internship">Internship</option>
                    </select>
                  </label>
                </div>
              )}
            </>
          )}
          {item.status !== 'expired' && (
            <Input
              label={completed ? 'Reason for reopening' : 'Reason if rejecting'}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={600}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {canApprove && (
              <Button
                disabled={!checked || save.isPending}
                onClick={() =>
                  save.mutate({
                    ...identity,
                    action: 'approve',
                    verified: true,
                    ...(publish
                      ? {
                          publication: {
                            permissionConfirmed: true,
                            dateOnly,
                            department: department.trim() || undefined,
                            employmentType: employmentType || undefined,
                          },
                        }
                      : {}),
                  })
                }
              >
                {publish ? 'Approve and publish' : 'Approve'}
              </Button>
            )}
            {item.status !== 'rejected' && item.enabled && current && <NoticeEditor sources={sources} item={item} />}
            {item.status !== 'expired' && (
              <Button
                variant={completed ? 'outline' : 'destructive'}
                disabled={!reason.trim() || save.isPending}
                onClick={() => save.mutate({ ...identity, action: completed ? 'reopen' : 'reject', reason })}
              >
                {completed ? 'Reopen' : 'Reject'}
              </Button>
            )}
          </div>
        </div>
      </details>
    </Card>
  );
}
