'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { api } from '@/lib/api/client';
import { useToast } from '@/hooks/use-toast';
import { formatKES, getErrorMessage } from '@/lib/utils';
import {
  GroupProjectSchema,
  PROJECT_STATUS_LABELS,
  type GroupProject,
  type GroupProjectInput,
} from '@/lib/groups/projects';

export default function ProjectsPage() {
  const { user, sessionRevision } = useAuth();
  return isTenantUser(user) ? (
    <Projects
      key={user.groupId}
      groupId={user.groupId}
      userId={user.id}
      sessionRevision={sessionRevision}
      canEdit={['chairperson', 'secretary', 'treasurer'].includes(user.groupRole)}
    />
  ) : null;
}

function Projects({
  groupId,
  userId,
  sessionRevision,
  canEdit,
}: {
  groupId: string;
  userId: string;
  sessionRevision: number;
  canEdit: boolean;
}) {
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<GroupProject | 'new' | null>(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = ['group-projects', groupId] as const;
  const query = useQuery({
    queryKey: [...key, page],
    queryFn: () => api.get<{ items: GroupProject[]; hasNext: boolean }>(`/projects?page=${page}`),
  });
  const impactCapability = useQuery({
    queryKey: ['project-impact-available', groupId, userId, sessionRevision],
    queryFn: () => api.get<{ enabled: boolean }>('/projects/impact'),
    enabled: canEdit,
    retry: false,
    staleTime: 30000,
  });
  const save = useMutation({
    mutationFn: (input: GroupProjectInput) =>
      editing && editing !== 'new'
        ? api.patch<GroupProject>('/projects', { ...input, id: editing.id })
        : api.post<GroupProject>('/projects', input),
    onSuccess: async () => {
      if (editing === 'new') setPage(1);
      await qc.invalidateQueries({ queryKey: key });
      setEditing(null);
      toast({ title: 'Project saved' });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = GroupProjectSchema.safeParse({
      name: form.get('name'),
      description: form.get('description'),
      budget: Number(form.get('budget')),
      dueDate: form.get('dueDate') || null,
      status: form.get('status'),
    });
    if (input.success) save.mutate(input.data);
    else
      toast({
        title: 'Check the project details',
        description: input.error.issues[0]?.message,
        variant: 'destructive',
      });
  }

  const project = editing && editing !== 'new' ? editing : null;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Projects"
        description="Manage project budgets, deadlines and progress."
        actions={
          canEdit && (
            <Button
              onClick={() => {
                save.reset();
                setEditing('new');
              }}
            >
              New project
            </Button>
          )
        }
      />
      {query.isPending && <p role="status">Loading projects…</p>}
      {query.isError && (
        <div role="alert" className="space-y-2">
          <p>{getErrorMessage(query.error)}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {query.data?.items.length === 0 && <p className="text-muted-foreground">No projects yet.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {query.data?.items.map((item) => (
          <Card key={item.id}>
            <CardHeader>
              <CardTitle>{item.name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {item.description && (
                <p className="whitespace-pre-wrap break-words text-muted-foreground">{item.description}</p>
              )}
              <dl className="grid grid-cols-2 gap-y-2">
                <dt>Budget</dt>
                <dd>{formatKES(Number(item.budget))}</dd>
                <dt>Due date</dt>
                <dd>{item.dueDate ?? '—'}</dd>
                <dt>Status</dt>
                <dd>{PROJECT_STATUS_LABELS[item.status]}</dd>
              </dl>
              {canEdit &&
                !impactCapability.isFetching &&
                !impactCapability.isError &&
                !impactCapability.isPaused &&
                impactCapability.data?.enabled && (
                  <Button variant="outline" size="sm" asChild>
                    <Link href={'/projects/' + item.id + '/impact'}>Project Impact</Link>
                  </Button>
                )}
              {canEdit && (
                <Button
                  aria-label={`Edit ${item.name}`}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    save.reset();
                    setEditing(item);
                  }}
                >
                  Edit project
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {(page > 1 || query.data?.hasNext) && (
        <div className="flex items-center gap-3">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>Page {page}</span>
          <Button variant="outline" disabled={!query.data?.hasNext} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setEditing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{project ? 'Edit project' : 'New project'}</DialogTitle>
            <DialogDescription>Set a budget, deadline and status for your group’s project.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submit}>
            <fieldset disabled={save.isPending} className="space-y-3">
              <Label htmlFor="project-name">Project name</Label>
              <Input id="project-name" name="name" defaultValue={project?.name} maxLength={120} required />
              <Label htmlFor="project-description">Description</Label>
              <Textarea
                id="project-description"
                name="description"
                defaultValue={project?.description}
                maxLength={1000}
              />
              <Label htmlFor="project-budget">Budget (KES)</Label>
              <Input
                id="project-budget"
                name="budget"
                type="number"
                min="0"
                max="999999999999.99"
                step="0.01"
                defaultValue={project?.budget ?? '0'}
                required
              />
              <Label htmlFor="project-due">Due date</Label>
              <Input id="project-due" name="dueDate" type="date" defaultValue={project?.dueDate ?? ''} />
              <Label htmlFor="project-status">Status</Label>
              <select
                id="project-status"
                name="status"
                className="h-10 w-full rounded-md border bg-background px-3"
                defaultValue={project?.status ?? 'planned'}
              >
                {Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </fieldset>
            {save.isError && (
              <p role="alert" className="text-destructive">
                {getErrorMessage(save.error)}
              </p>
            )}
            <Button disabled={save.isPending} type="submit">
              {save.isPending ? 'Saving…' : 'Save project'}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
