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
import { OUTREACH_SIGNATURE, type OutreachDraft } from '@/lib/enterprise-outreach';

const endpoint = '/api/admin/enterprise-outreach';
const queryKey = ['admin', 'enterprise-outreach'] as const;
const labels = { draft: 'Draft', pending_review: 'Pending review', approved: 'Approved' };

type DraftChange = { action: 'edit'; subject: string; body: string } | { action: 'submit' | 'approve' | 'return' };

function DraftCard({ draft }: { draft: OutreachDraft }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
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
              readOnly={!editable}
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
              readOnly={!editable}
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
                  disabled={changed || update.isPending}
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
                  disabled={update.isPending}
                  onClick={() => update.mutate({ action: 'return' })}
                >
                  Return to draft
                </Button>
                <Button
                  type="button"
                  disabled={update.isPending || draft.submitted_by === user?.id}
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
          {update.isError && (
            <p role="alert" className="text-sm text-destructive">
              {update.error.message}
            </p>
          )}
        </form>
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
      {isPending && <p>Loading drafts…</p>}
      {isError && <p role="alert">Could not load outreach drafts.</p>}
      {data?.map((draft) => (
        <DraftCard key={`${draft.id}:${draft.revision}`} draft={draft} />
      ))}
    </div>
  );
}
