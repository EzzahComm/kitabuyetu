'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { adminFetch } from '@/hooks/use-admin';
import { useAuth } from '@/lib/auth/context';
import {
  OUTREACH_ELIGIBILITY,
  OUTREACH_SIGNATURE,
  OUTREACH_SENDER,
  type OutreachDraft,
  type OutreachEligibility,
} from '@/lib/enterprise-outreach';

const endpoint = '/api/admin/enterprise-outreach';
const queryKey = ['admin', 'enterprise-outreach'] as const;
const labels = { draft: 'Draft', pending_review: 'Pending review', approved: 'Approved' };

type DraftChange =
  | { action: 'edit'; subject: string; body: string }
  | { action: 'submit' | 'approve' | 'return' }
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

function DraftCard({ draft }: { draft: OutreachDraft }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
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
    onSuccess: (updated) => {
      queryClient.setQueryData<OutreachDraft[]>(queryKey, (drafts) =>
        drafts?.map((item) => (item.id === updated.id ? updated : item)),
      );
    },
  });

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update.mutate({ action: 'edit', subject, body });
  }

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">{draft.organization}</h2>
          <p className="text-sm text-muted-foreground">{labels[draft.status]}</p>
        </div>
        <p className="text-sm">
          {draft.email} ·{' '}
          <a className="underline" href={draft.source_url}>
            Contact source
          </a>{' '}
          checked {draft.source_checked_on}
        </p>
        <form onSubmit={save} className="space-y-3">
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
          <div className="whitespace-pre-wrap text-sm">{OUTREACH_SIGNATURE}</div>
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
                  disabled={eligibilityChanged || update.isPending || draft.submitted_by === user?.id}
                  onClick={() => update.mutate({ action: 'approve' })}
                >
                  Approve draft
                </Button>
              </>
            )}
          </div>
          {draft.status === 'pending_review' && draft.submitted_by === user?.id && (
            <p className="text-sm text-muted-foreground">Another administrator must approve this draft.</p>
          )}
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
          <p role="alert" className="text-sm text-destructive">
            {update.error.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function EnterpriseOutreachPage() {
  const { user } = useAuth();
  const allowed = user?.platformRole === 'super_admin';
  const { data, isPending, isError } = useQuery({
    queryKey,
    queryFn: () => adminFetch<OutreachDraft[]>(endpoint),
    enabled: allowed,
  });

  if (!allowed) return <p>Enterprise outreach requires platform administrator access.</p>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kenya NGO Enterprise Acquisition"
        description="Review introductory emails for the pilot. Approval records a review decision only."
      />
      <p className="text-sm text-muted-foreground">
        From and Reply-To: {OUTREACH_SENDER.name} &lt;{OUTREACH_SENDER.address}&gt;
      </p>
      {isPending && <p>Loading drafts…</p>}
      {isError && <p role="alert">Could not load outreach drafts.</p>}
      {data && <AddProspect />}
      {data?.map((draft) => (
        <DraftCard key={`${draft.id}:${draft.revision}`} draft={draft} />
      ))}
    </div>
  );
}
