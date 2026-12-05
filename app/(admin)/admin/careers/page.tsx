'use client';

import { ReviewerAccess } from '@/components/hr/reviewer-access';
import { VacancySettings } from '@/components/hr/vacancy-settings';
import { useState } from 'react';
import Link from 'next/link';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@/components/ui/table';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { adminFetch, useCareersOverview, useApplications } from '@/hooks/use-admin';
import { formatDate } from '@/lib/utils';
import { JOB_APPLICATION_STAGES } from '@/lib/validators/careers.schema';

const STAGE_VARIANT: Record<string, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  applied: 'secondary',
  screening: 'default',
  interview: 'default',
  offer: 'default',
  hired: 'default',
  rejected: 'destructive',
};

export default function CareersApplicationsPage() {
  const [routeError, setRouteError] = useState('');
  const [stage, setStage] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const { data: overview, refetch: refreshOverview } = useCareersOverview();
  const {
    data: filtered,
    isLoading,
    error,
  } = useApplications({ jobSlug: role || undefined, stage: stage || undefined, page });
  const counts = Object.fromEntries(
    JOB_APPLICATION_STAGES.map((s) => [
      s,
      overview?.counts.filter((c) => (!role || c.job_slug === role) && c.stage === s).reduce((n, c) => n + c.n, 0) ?? 0,
    ]),
  );
  const total = stage ? counts[stage] : Object.values(counts).reduce((sum, n) => sum + n, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Careers — Applications"
        description="Candidates who applied through the public careers pages."
      />

      <VacancySettings />
      <ReviewerAccess />
      {overview && (
        <Card>
          <CardContent className="space-y-2 pt-4">
            <h2 className="font-medium">Mail queue · {overview.mode}</h2>
            <p className="text-sm">
              {overview.health.pending} due · Oldest {overview.health.oldest} min · {overview.health.retries} retrying ·{' '}
              {overview.health.failed} failed · {overview.health.bounces} bounced · {overview.health.review} need review
            </p>
            {routeError && <p role="alert">{routeError}</p>}
            {overview.issues.length > 0 && (
              <details>
                <summary>Review recent mail issues</summary>
                {overview.issues.map((m) => (
                  <p key={m.id} className="text-sm">
                    {m.kind.replaceAll('_', ' ')} · {m.status.replaceAll('_', ' ')} ·{' '}
                    {m.failure_code?.replaceAll('_', ' ')}{' '}
                    {m.application_id && (
                      <Link className="underline" href={'/admin/careers/' + m.application_id}>
                        Open application
                      </Link>
                    )}
                  </p>
                ))}
              </details>
            )}
            {overview.pauses.map((p) => (
              <p role="alert" key={p.route}>
                {p.route} paused · {p.reason.replaceAll('_', ' ')}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await adminFetch('/api/admin/careers/overview', {
                        method: 'POST',
                        json: { verified: true, route: p.route },
                      });
                      await refreshOverview();
                    } catch {
                      setRouteError('Could not resume the route.');
                    }
                  }}
                >
                  I verified the sender. Resume route
                </Button>
              </p>
            ))}
          </CardContent>
        </Card>
      )}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {JOB_APPLICATION_STAGES.map((s) => (
          <StatCard
            key={s}
            title={s.replace('_', ' ')}
            value={counts[s]}
            icon={Users}
            accent={s === 'hired' ? 'green' : s === 'rejected' ? 'red' : 'blue'}
          />
        ))}
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-4">
          <select
            aria-label="Vacancy"
            value={role}
            onChange={(e) => {
              setPage(1);
              setRole(e.target.value);
            }}
            className="h-8 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">All vacancies</option>
            {overview?.roles.map((r) => (
              <option key={r.job_slug} value={r.job_slug}>
                {r.job_title}
              </option>
            ))}
          </select>
          <select
            aria-label="Stage"
            value={stage}
            onChange={(e) => {
              setPage(1);
              setStage(e.target.value);
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">All stages</option>
            {JOB_APPLICATION_STAGES.map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {error ? (
            <p className="p-6" role="alert">
              {error.message}
            </p>
          ) : isLoading ? (
            <p className="p-6 text-sm text-muted-foreground">Loading…</p>
          ) : !filtered || filtered.length === 0 ? (
            <p className="p-16 text-center text-sm text-muted-foreground">No applications match these filters.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Age</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Next action</TableHead>
                  <TableHead>Stage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <Link href={`/admin/careers/${a.id}`} className="font-medium hover:underline">
                        {a.applicant_name}
                      </Link>
                      <p className="text-xs text-muted-foreground">{a.applicant_email}</p>
                    </TableCell>
                    <TableCell>{a.job_title}</TableCell>
                    <TableCell title={formatDate(a.created_at)}>{a.age_days} days</TableCell>
                    <TableCell>{overview?.reviewers.find((r) => r.id === a.owner_id)?.name || 'Unassigned'}</TableCell>
                    <TableCell>{a.next_action || '—'}</TableCell>
                    <TableCell>
                      <Badge variant={STAGE_VARIANT[a.stage]}>{a.stage.replace('_', ' ')}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {(total > 50 || page > 1) && (
        <nav aria-label="Applications pages" className="flex items-center gap-3">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {Math.max(1, Math.ceil(total / 50))}
          </span>
          <Button variant="outline" disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
