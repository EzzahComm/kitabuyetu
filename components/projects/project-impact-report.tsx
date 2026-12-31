'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { BarSeriesChart } from '@/components/shared/charts';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import {
  ImpactReportRangeSchema,
  formatImpactDecimal,
  impactSummaryDisplay,
  type ImpactReport,
  type ImpactRelease,
  type ImpactReleaseAction,
  type ImpactReportRange,
} from '@/lib/groups/project-impact-report';

const summaryLabel = (a: string) =>
  a === 'sum'
    ? 'Sum of observed periods'
    : a === 'latest'
      ? 'Latest approved period'
      : 'Non-additive (individual periods only)';
const select = 'h-10 rounded-md border bg-background px-3';

export function ProjectImpactReport({
  groupId,
  userId,
  projectId,
  sessionRevision,
  canStage,
}: {
  groupId: string;
  userId: string;
  projectId: string;
  sessionRevision: number;
  canStage: boolean;
}) {
  const qc = useQueryClient();
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(today.slice(0, 4) + '-01-01');
  const [to, setTo] = useState(today);
  const [range, setRange] = useState<ImpactReportRange | null>(null);
  const [message, setMessage] = useState('');
  const [chartIndicator, setChartIndicator] = useState('');
  const [selection, setSelection] = useState<string[]>([]);
  const [audience, setAudience] = useState<'partner' | 'public'>('partner');
  const [org, setOrg] = useState('');
  const [attest, setAttest] = useState(false);
  const [reviewed, setReviewed] = useState<string[]>([]);
  const base = ['project-impact', groupId, userId, projectId, sessionRevision];
  const report = useQuery({
    queryKey: [...base, 'report', range],
    enabled: !!range,
    queryFn: () =>
      api.get<ImpactReport>(
        '/projects/impact?' + new URLSearchParams({ projectId, view: 'report', from: range!.from, to: range!.to }),
      ),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const releasePath = '/projects/impact/releases?' + new URLSearchParams({ projectId });
  const releases = useQuery({
    queryKey: [...base, 'releases'],
    enabled: !!range,
    queryFn: () => api.get<{ enabled: boolean; items: ImpactRelease[]; organizations: { id: string }[] }>(releasePath),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const change = useMutation({
    mutationFn: (action: ImpactReleaseAction) => api.post('/projects/impact/releases', action),
    onSuccess: async () => {
      setMessage('Snapshot action recorded. Publication is not automatic.');
      setAttest(false);
      setReviewed([]);
      await qc.invalidateQueries({ queryKey: [...base, 'releases'] });
    },
    onError: (e) => setMessage(getErrorMessage(e)),
  });
  async function download(id: string) {
    try {
      const snapshot = await api.get<unknown>(releasePath + '&publicReleaseId=' + encodeURIComponent(id));
      const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'project-impact-public-' + id + '.json';
      a.click();
      URL.revokeObjectURL(url);
      setMessage('Approved public snapshot downloaded. It is not published.');
    } catch (e) {
      setMessage(getErrorMessage(e));
    }
  }
  const data = report.isFetching || report.isError || report.isPaused ? undefined : report.data;
  const chart = range && data?.series?.find((s) => s.indicator.id === chartIndicator);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Approved impact report</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Only independently approved observations are included. Unreported periods are not zero. Indicator versions are
          kept separate; incomplete periods are not prorated.
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = ImpactReportRangeSchema.safeParse({ from, to });
            if (!parsed.success) {
              setMessage('Choose a valid interval of up to 367 days.');
              return;
            }
            setMessage('');
            setSelection([]);
            setAttest(false);
            if (range?.from === from && range?.to === to) void report.refetch();
            else setRange(parsed.data);
          }}
        >
          <div>
            <Label htmlFor="impact-from">From</Label>
            <Input id="impact-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="impact-to">Through</Label>
            <Input id="impact-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} required />
          </div>
          <Button type="submit" disabled={report.isFetching}>
            Load approved report
          </Button>
        </form>
        {message && (
          <p role="status" className="text-sm">
            {message}
          </p>
        )}
        {range && (report.isFetching || report.isPaused) && <p role="status">Checking current report access…</p>}
        {report.isError && (
          <p role="alert">
            Report unavailable. No private cached values will be shown. {getErrorMessage(report.error)}
          </p>
        )}
        {range && data && !report.isError && !report.isFetching && (
          <>
            <p className="text-sm">
              {data.included} approved observation rows · {data.explicitMissing} explicitly missing ·{' '}
              {data.lastReviewedAt
                ? 'Latest review: ' + new Date(data.lastReviewedAt).toLocaleString()
                : 'No reviewed observations'}
            </p>
            <p className="text-xs text-muted-foreground">
              Counts refer to reporting rows, not beneficiaries or coverage of all expected periods. These are reported
              programme indicators, not audited financial statements.
            </p>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              Visualize reporting periods
              <select className={select} value={chartIndicator} onChange={(e) => setChartIndicator(e.target.value)}>
                <option value="">Choose indicator</option>
                {data.series
                  .filter((s) => s.observations.length > 0)
                  .map((s) => (
                    <option key={s.indicator.id} value={s.indicator.id}>
                      {s.indicator.name} v{s.indicator.version}
                    </option>
                  ))}
              </select>
            </label>
            {chart && (
              <div className="space-y-1">
                <p className="text-xs">
                  Reported {chart.indicator.unit} per period. Missing values are gaps; exact decimal values are below.
                </p>
                <div className="h-56">
                  <BarSeriesChart
                    xKey="period"
                    money={false}
                    axisWidth={88}
                    data={chart.observations.map((p) => ({
                      period: p.periodEnd,
                      value: p.value === null ? null : Number(p.value),
                    }))}
                    series={[{ key: 'value', label: chart.indicator.name }]}
                  />
                </div>
              </div>
            )}
            {data.series.length === 0 && <p>No indicators registered.</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {data.series.map((row) => (
                <details key={row.indicator.id} className="rounded-md border p-3">
                  <summary className="cursor-pointer">
                    <span className="font-medium">
                      {row.indicator.name} (v{row.indicator.version})
                    </span>
                    <br />
                    <span className="text-xl font-semibold">
                      {impactSummaryDisplay(row)} {row.summary !== null && row.indicator.unit}
                    </span>
                    <br />
                    <span className="text-xs">
                      {summaryLabel(row.indicator.aggregation)} · {row.observed} observed · {row.missing} explicitly
                      missing
                    </span>
                  </summary>
                  <p className="mt-2 text-sm">{row.indicator.definition}</p>
                  {row.indicator.target !== null && (
                    <p className="text-sm">
                      Configured target: {formatImpactDecimal(row.indicator.target)} {row.indicator.unit} (compare only
                      against the same reporting period).
                    </p>
                  )}
                  <div className="mt-2 space-y-1">
                    {row.observations.map((point) => (
                      <div
                        className="grid grid-cols-[1fr_auto] gap-2 text-sm"
                        key={point.periodStart + point.periodEnd}
                      >
                        <span>
                          {point.periodStart} – {point.periodEnd}
                        </span>
                        <span>{point.value === null ? 'Missing' : formatImpactDecimal(point.value)}</span>
                      </div>
                    ))}
                    {!row.observations.length && <p className="text-sm">No approved rows in this window.</p>}
                  </div>
                </details>
              ))}
            </div>
            {releases.isError && <p role="alert">Sharing is currently unavailable; no snapshot has been published.</p>}
            {releases.data?.enabled && !releases.isError && !releases.isFetching && !releases.isPaused && (
              <section className="space-y-4 rounded-md border p-4">
                <h3 className="font-semibold">Controlled report sharing</h3>
                <p className="text-sm text-muted-foreground">
                  Internal approval is not permission to disclose. A separate maker/checker review is required.
                  Snapshots expire in seven days; public copies cannot reliably be recalled once distributed.
                </p>
                {canStage && (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!range || !attest || !selection.length) return;
                      change.mutate({
                        action: 'stage',
                        release: {
                          projectId,
                          range,
                          indicatorIds: selection,
                          audience,
                          organizationId: audience === 'partner' ? org : null,
                          privacyReviewed: true,
                        },
                      });
                    }}
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-medium">Choose up to 12 summary indicators</p>
                      {data.series
                        .filter((s) => s.summary !== null && s.indicator.aggregation !== 'non_additive')
                        .map((s) => (
                          <label key={s.indicator.id} className="flex gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={selection.includes(s.indicator.id)}
                              disabled={selection.length >= 12 && !selection.includes(s.indicator.id)}
                              onChange={(e) => {
                                setSelection((old) =>
                                  e.target.checked ? [...old, s.indicator.id] : old.filter((x) => x !== s.indicator.id),
                                );
                                setAttest(false);
                              }}
                            />
                            {s.indicator.name} v{s.indicator.version}
                          </label>
                        ))}
                    </div>
                    <label className="flex flex-wrap gap-2 text-sm">
                      Audience{' '}
                      <select
                        className={select}
                        value={audience}
                        onChange={(e) => {
                          setAudience(e.target.value === 'public' ? 'public' : 'partner');
                          setAttest(false);
                        }}
                      >
                        <option value="partner">Approved linked organization</option>
                        <option value="public">Public snapshot (download only)</option>
                      </select>
                    </label>
                    {audience === 'partner' && (
                      <label className="block text-sm">
                        Approved linked organization{' '}
                        <select
                          className={select}
                          value={org}
                          required
                          onChange={(e) => {
                            setOrg(e.target.value);
                            setAttest(false);
                          }}
                        >
                          <option value="">Select exact organization ID</option>
                          {releases.data.organizations.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.id}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="flex gap-2 text-sm">
                      <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} /> I have
                      authority for this exact audience, reviewed the aggregate labels and values for personal/sensitive
                      information and small-group or inference risk, and understand that public copies cannot be
                      recalled.
                    </label>
                    <Button
                      type="submit"
                      disabled={!attest || !selection.length || (audience === 'partner' && !org) || change.isPending}
                    >
                      Request independent release review
                    </Button>
                  </form>
                )}
                {releases.data.items.map((r) => (
                  <div className="rounded border p-3 space-y-2" key={r.id}>
                    <p className="font-medium">
                      {r.audience} · {r.status} · {r.id}
                    </p>
                    <p className="text-xs">
                      Window {r.payload.range.from} to {r.payload.range.to}. Expires{' '}
                      {new Date(r.expiresAt).toLocaleString()}. {r.organizationId && 'Organization ' + r.organizationId}
                    </p>
                    <ul className="text-sm list-disc pl-5">
                      {r.payload.indicators.map((i) => (
                        <li key={i.code + ':' + i.version}>
                          {i.name} v{i.version}: {formatImpactDecimal(i.summary)} {i.unit} ({i.aggregation};{' '}
                          {i.observed} observed, {i.missing} missing)
                        </li>
                      ))}
                    </ul>
                    {r.status === 'pending' && r.createdBy !== userId && (
                      <>
                        <label className="flex gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={reviewed.includes(r.id)}
                            onChange={(e) =>
                              setReviewed((old) => (e.target.checked ? [...old, r.id] : old.filter((i) => i !== r.id)))
                            }
                          />{' '}
                          Independently verified authority, audience, values and privacy risk for this exact release.
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            disabled={!reviewed.includes(r.id) || change.isPending}
                            onClick={() =>
                              change.mutate({
                                action: 'review',
                                projectId,
                                releaseId: r.id,
                                decision: 'approved',
                                privacyReviewed: true,
                              })
                            }
                          >
                            Approve exact snapshot
                          </Button>
                          <Button
                            variant="outline"
                            disabled={change.isPending}
                            onClick={() =>
                              change.mutate({
                                action: 'review',
                                projectId,
                                releaseId: r.id,
                                decision: 'rejected',
                                privacyReviewed: true,
                              })
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      </>
                    )}
                    {r.status === 'pending' && r.createdBy === userId && (
                      <p className="text-sm">Another officer must review this snapshot.</p>
                    )}
                    {r.status === 'approved' && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          disabled={change.isPending}
                          onClick={() => change.mutate({ action: 'revoke', projectId, releaseId: r.id })}
                        >
                          Revoke access
                        </Button>
                        {r.audience === 'public' && !r.expired && (
                          <Button variant="outline" onClick={() => void download(r.id)}>
                            Download approved public snapshot
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {!releases.data.items.length && <p className="text-sm">No release requested.</p>}
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
