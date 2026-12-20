'use client';

import { useDeferredValue, useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, Mail, Search } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/client';
import { adminFetch } from '@/hooks/use-admin';
import { MarketingNav } from '@/components/admin/marketing-nav';
import { useAuth } from '@/lib/auth/context';
import {
  OUTREACH_ELIGIBILITY,
  OUTREACH_OPTOUT,
  OUTREACH_SIGNATURE,
  OUTREACH_SENDER,
  type OutreachDraft,
  type OutreachDraftSummary,
  type OutreachEligibility,
} from '@/lib/enterprise-outreach';

const endpoint = '/api/admin/enterprise-outreach';
const queryKey = ['admin', 'enterprise-outreach', 'summaries'] as const;
const detailKey = (id: string, revision: number) => ['admin', 'enterprise-outreach', 'draft', id, revision] as const;

function summarizeDraft(draft: OutreachDraft): OutreachDraftSummary {
  const { id, organization, email, subject, status, eligibility, revision, submitted_by } = draft;
  return { id, organization, email, subject, status, eligibility, revision, submitted_by };
}
const labels = { draft: 'Draft', pending_review: 'Pending review', approved: 'Approved' };
const deliveryLabels = {
  queued: 'Queued for delivery',
  sending: 'Awaiting delivery confirmation',
  sent: 'Accepted by the mail server',
  blocked: 'Delivery blocked by eligibility or opt-out',
  needs_attention: 'Delivery uncertain. Check the mailbox before contacting again.',
};

type DraftChange =
  | { action: 'edit'; subject: string; body: string }
  | { action: 'submit' | 'approve' | 'approve_and_send' | 'return' }
  | { action: 'eligibility'; eligibility: OutreachEligibility; reason: string };

function AddProspect() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: (fields: FormData) =>
      adminFetch<OutreachDraft>(endpoint, { method: 'POST', json: Object.fromEntries(fields) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      setOpen(false);
    },
  });

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Button type="button" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Close prospect form' : 'Add prospect'}
        </Button>
        {open && (
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate(new FormData(event.currentTarget));
            }}
          >
            <label className="space-y-1 text-sm">
              Organization
              <Input name="organization" required maxLength={200} />
            </label>
            <label className="space-y-1 text-sm">
              Business email
              <Input name="email" type="email" required maxLength={254} />
            </label>
            <label className="space-y-1 text-sm">
              Source URL
              <Input name="source_url" type="url" required maxLength={2048} />
            </label>
            <label className="space-y-1 text-sm">
              Date source was checked
              <Input name="source_checked_on" type="date" required />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              Subject
              <Input name="subject" required maxLength={200} />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              Introductory message
              <Textarea name="body" required maxLength={10000} rows={5} />
            </label>
            <div className="sm:col-span-2">
              <Button disabled={create.isPending}>Create draft</Button>
              {create.isError && (
                <p role="alert" className="mt-2 text-sm text-destructive">
                  {create.error.message}
                </p>
              )}
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

const eligibilityLabels = {
  pending: 'Pending',
  eligible: 'Eligible',
  ineligible: 'Ineligible',
};

function DraftCard({ draft }: { draft: OutreachDraftSummary }) {
  const [wasOpened, setWasOpened] = useState(false);
  return (
    <Card>
      <details
        className="group"
        onToggle={(event) => {
          if (event.currentTarget.open) setWasOpened(true);
        }}
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-lg p-4 focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 flex-1">
            <h2 className="break-words font-semibold">{draft.organization}</h2>
            <p className="break-words text-sm text-muted-foreground">{draft.subject}</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-muted px-2.5 py-1">{labels[draft.status]}</span>
            <span className="rounded-full border px-2.5 py-1">Eligibility: {eligibilityLabels[draft.eligibility]}</span>
          </div>
          <ChevronDown aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        {wasOpened && <DraftDetails id={draft.id} revision={draft.revision} />}
      </details>
    </Card>
  );
}

function DraftDetails({ id, revision }: { id: string; revision: number }) {
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: detailKey(id, revision),
    queryFn: () => adminFetch<OutreachDraft>(`${endpoint}?id=${encodeURIComponent(id)}`),
    refetchInterval: ({ state }) =>
      state.data?.delivery_status === 'queued' || state.data?.delivery_status === 'sending' ? 30_000 : false,
  });

  if (isPending)
    return (
      <CardContent>
        <p role="status">Loading email draft…</p>
      </CardContent>
    );
  if (isError && !data) {
    return (
      <CardContent className="flex flex-wrap items-center gap-3">
        <p role="alert">Could not load this draft.</p>
        <Button type="button" variant="outline" onClick={() => void refetch()}>
          Retry
        </Button>
      </CardContent>
    );
  }
  if (!data) return null;

  return <DraftEditor key={data.revision} draft={data} />;
}

function DraftEditor({ draft }: { draft: OutreachDraft }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [showPreview, setShowPreview] = useState(draft.status !== 'draft');
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [eligibility, setEligibility] = useState(draft.eligibility);
  const [reason, setReason] = useState(draft.eligibility_reason ?? '');
  const eligibilityChanged = eligibility !== draft.eligibility || reason !== (draft.eligibility_reason ?? '');
  const changed = subject !== draft.subject || body !== draft.body;
  const editable = draft.status === 'draft';
  const update = useMutation({
    mutationFn: (change: DraftChange) =>
      adminFetch<OutreachDraft>(endpoint, {
        method: 'PATCH',
        json: { id: draft.id, revision: draft.revision, ...change },
      }),
    onSuccess: async (updated) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      const summary = summarizeDraft(updated);
      queryClient.setQueryData(detailKey(updated.id, updated.revision), updated);
      queryClient.setQueryData<OutreachDraftSummary[]>(queryKey, (drafts) =>
        drafts?.map((item) => (item.id === updated.id && item.revision < updated.revision ? summary : item)),
      );
    },
  });

  async function reloadDraft() {
    await queryClient.invalidateQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey: ['admin', 'enterprise-outreach', 'draft', draft.id] });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update.mutate({ action: 'edit', subject, body });
  }

  return (
    <CardContent className="space-y-4 border-t pt-4">
      <p className="text-sm">
        {draft.email} ·{' '}
        <a className="underline" href={draft.source_url}>
          Contact source
        </a>{' '}
        checked {draft.source_checked_on}
      </p>
      {editable && (
        <Button type="button" variant="outline" onClick={() => setShowPreview(!showPreview)} aria-pressed={showPreview}>
          {showPreview ? 'Edit message' : 'Preview email'}
        </Button>
      )}
      <form onSubmit={save} className="space-y-3">
        {showPreview ? (
          <div className="space-y-3 rounded-md border bg-muted/30 p-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
              <dt className="font-medium">From</dt>
              <dd>
                {OUTREACH_SENDER.name} &lt;{OUTREACH_SENDER.address}&gt;
              </dd>
              <dt className="font-medium">To</dt>
              <dd>{draft.email}</dd>
              <dt className="font-medium">Subject</dt>
              <dd>{subject}</dd>
            </dl>
            <p className="whitespace-pre-wrap break-words border-t pt-3">{body}</p>
            <p className="whitespace-pre-wrap break-words">{OUTREACH_SIGNATURE}</p>
            {draft.delivery_enabled && <p>{OUTREACH_OPTOUT}</p>}
          </div>
        ) : (
          <>
            <label className="block space-y-1 text-sm">
              Subject
              <Input
                required
                maxLength={200}
                value={subject}
                readOnly={!editable || eligibilityChanged || update.isPending}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              Message
              <Textarea
                required
                maxLength={10000}
                rows={8}
                value={body}
                readOnly={!editable || eligibilityChanged || update.isPending}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {editable && (
            <>
              <Button type="submit" variant="outline" disabled={!changed || update.isPending}>
                Save changes
              </Button>
              <Button
                type="button"
                disabled={changed || eligibilityChanged || update.isPending}
                onClick={() => update.mutate({ action: 'submit' })}
              >
                Submit for review
              </Button>
            </>
          )}
          {draft.status === 'pending_review' && (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={eligibilityChanged || update.isPending}
                onClick={() => update.mutate({ action: 'return' })}
              >
                Return to draft
              </Button>
              <Button
                type="button"
                disabled={
                  eligibilityChanged ||
                  update.isPending ||
                  draft.submitted_by === user?.id ||
                  (draft.delivery_enabled === true && draft.eligibility !== 'eligible')
                }
                onClick={() => update.mutate({ action: draft.delivery_enabled ? 'approve_and_send' : 'approve' })}
              >
                {draft.delivery_enabled ? 'Approve and send' : 'Approve draft'}
              </Button>
            </>
          )}
        </div>
        {draft.status === 'pending_review' && draft.submitted_by === user?.id && (
          <p className="text-sm text-muted-foreground">Another administrator must approve this draft.</p>
        )}
        {draft.delivery_status && <p role="status">{deliveryLabels[draft.delivery_status]}</p>}
      </form>
      <form
        className="space-y-3 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          update.mutate({ action: 'eligibility', eligibility, reason });
        }}
      >
        <h3 className="text-sm font-semibold">Outreach eligibility</h3>
        <label className="block space-y-1 text-sm">
          Decision
          <select
            className="block rounded-md border bg-background px-3 py-2"
            value={eligibility}
            disabled={changed || update.isPending}
            onChange={(event) => setEligibility(event.target.value as OutreachEligibility)}
          >
            {OUTREACH_ELIGIBILITY.map((value) => (
              <option key={value} value={value}>
                {eligibilityLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1 text-sm">
          Reason or supporting evidence
          <Textarea
            required
            maxLength={2000}
            rows={2}
            value={reason}
            readOnly={changed || update.isPending}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <Button type="submit" variant="outline" disabled={!eligibilityChanged || changed || update.isPending}>
          Save eligibility
        </Button>
        {eligibilityChanged && (
          <Button
            type="button"
            variant="ghost"
            disabled={update.isPending}
            onClick={() => {
              setEligibility(draft.eligibility);
              setReason(draft.eligibility_reason ?? '');
            }}
          >
            Discard eligibility changes
          </Button>
        )}
      </form>
      {update.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {update.error.message}
          </p>
          {update.error instanceof ApiError && update.error.status === 409 && (
            <Button type="button" variant="outline" onClick={() => void reloadDraft()}>
              Reload saved version
            </Button>
          )}
        </div>
      )}
    </CardContent>
  );
}

export default function EnterpriseOutreachPage() {
  const { user } = useAuth();
  const allowed = user?.platformRole === 'super_admin' || user?.platformRole === 'ceo';
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [eligibilityFilter, setEligibilityFilter] = useState('');
  const [readyForMe, setReadyForMe] = useState(false);
  const { data, isPending, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => adminFetch<OutreachDraftSummary[]>(`${endpoint}?view=summary`),
    enabled: allowed,
  });

  const searchTerm = useDeferredValue(search.trim().toLowerCase());
  const { counts, matches } = useMemo(() => {
    const counts = { draft: 0, pending_review: 0, approved: 0 };
    const matches = new Set<string>();
    for (const draft of data ?? []) {
      counts[draft.status]++;
      if (
        (!status || status === draft.status) &&
        (!eligibilityFilter || eligibilityFilter === draft.eligibility) &&
        (!readyForMe ||
          (draft.status === 'pending_review' && draft.eligibility === 'eligible' && draft.submitted_by !== user?.id)) &&
        [draft.organization, draft.email, draft.subject].some((value) => value.toLowerCase().includes(searchTerm))
      ) {
        matches.add(draft.id);
      }
    }
    return { counts, matches };
  }, [data, searchTerm, status, eligibilityFilter, readyForMe, user?.id]);

  if (!allowed) return <p>Enterprise outreach requires platform administrator access.</p>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Enterprise Outreach"
        breadcrumbs={[{ label: 'Admin', href: '/admin' }, { label: 'Marketing' }, { label: 'Enterprise Outreach' }]}
        description="Kenya NGO Enterprise Acquisition"
      />
      <MarketingNav active="outreach" />
      <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4 text-sm">
        <Mail aria-hidden className="mt-0.5 size-4 shrink-0" />
        <div>
          <p className="font-medium">Enterprise email review</p>
          <p className="text-muted-foreground">
            Review the recipient and message for each prospect. When delivery is enabled, Approve and send queues the
            reviewed message from {OUTREACH_SENDER.address}.
          </p>
        </div>
      </div>
      {isPending && <p role="status">Loading prospect drafts…</p>}
      {isError && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert">Could not load outreach drafts.</p>
          <Button variant="outline" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      )}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { key: '', label: 'All prospects', count: data.length },
              ...(Object.keys(labels) as (keyof typeof labels)[]).map((key) => ({
                key,
                label: labels[key],
                count: counts[key],
              })),
            ].map(({ key, label, count }) => (
              <Button
                key={key}
                variant={status === key ? 'secondary' : 'outline'}
                className="h-auto justify-between gap-2 whitespace-normal px-3 py-3 text-left"
                aria-pressed={status === key}
                onClick={() => {
                  setStatus(key);
                  setReadyForMe(false);
                }}
              >
                <span>{label}</span>
                <span className="font-semibold tabular-nums">{count}</span>
              </Button>
            ))}
          </div>
          <AddProspect />
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search prospect drafts"
              placeholder="Search organizations, emails or subjects"
              className="pl-9"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              Eligibility
              <select
                value={eligibilityFilter}
                onChange={(event) => {
                  setEligibilityFilter(event.target.value);
                  setReadyForMe(false);
                }}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                <option value="">All eligibility decisions</option>
                {OUTREACH_ELIGIBILITY.map((value) => (
                  <option key={value} value={value}>
                    {eligibilityLabels[value]}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant={readyForMe ? 'secondary' : 'outline'}
              aria-pressed={readyForMe}
              onClick={() => {
                setStatus('');
                setEligibilityFilter('');
                setReadyForMe(!readyForMe);
              }}
            >
              Ready for my review
            </Button>
            {(status || eligibilityFilter || readyForMe || search) && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setStatus('');
                  setEligibilityFilter('');
                  setReadyForMe(false);
                  setSearch('');
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground" role="status">
            {matches.size === 0
              ? 'No prospect drafts match the current filters.'
              : `${matches.size} of ${data.length} prospects`}
          </p>
          {data.map((draft) => (
            <div key={draft.id} hidden={!matches.has(draft.id)}>
              <DraftCard draft={draft} />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
