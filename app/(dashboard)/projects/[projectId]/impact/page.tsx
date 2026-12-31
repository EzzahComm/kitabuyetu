'use client';

import { useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { api } from '@/lib/api/client';
import { getErrorMessage } from '@/lib/utils';
import { ProjectImpactReport } from '@/components/projects/project-impact-report';
import { impactRowsFromCsv } from '@/lib/groups/project-impact-csv';
import {
  IMPACT_TEMPLATES,
  impactTemplateStarterCsv,
  planImpactTemplate,
  type ImpactTemplate,
} from '@/lib/groups/project-impact-templates';
import {
  IMPACT_OFFICERS,
  ImpactIndicatorSchema,
  ImpactImportSchema,
  type ImpactAction,
  type ImpactPage,
  type ImpactImportInput,
} from '@/lib/groups/project-impact';

const roleAllowed = (role: string) => (IMPACT_OFFICERS as readonly string[]).includes(role);
const selectClass = 'h-10 w-full rounded-md border bg-background px-3';
const sample = {
  sourceLabel: 'Synthetic example (not real project data)',
  sourceVersion: 'example-1',
  privacyReviewed: false,
  values: [
    {
      indicatorCode: 'demo_sales',
      indicatorVersion: 1,
      periodStart: '2026-01-01',
      periodEnd: '2026-01-31',
      value: '0',
      sourceRef: 'Example row 1',
    },
    {
      indicatorCode: 'demo_sales',
      indicatorVersion: 1,
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      value: null,
      sourceRef: 'Example row 2',
    },
  ],
  locations: [],
};
export default function ProjectImpactPage() {
  const { user, sessionRevision } = useAuth();
  const params = useParams<{ projectId: string }>();
  if (!isTenantUser(user) || !roleAllowed(user.groupRole))
    return <p role="alert">Project Impact is available only to authorized project officers.</p>;
  return (
    <ProjectImpact
      key={user.groupId + ':' + user.id + ':' + params.projectId + ':' + sessionRevision}
      groupId={user.groupId}
      userId={user.id}
      projectId={params.projectId}
      sessionRevision={sessionRevision}
      canStage={user.groupRole === 'chairperson'}
    />
  );
}
function ProjectImpact({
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
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | undefined>();
  const [message, setMessage] = useState('');
  const [json, setJson] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceVersion, setSourceVersion] = useState('');
  const [privacy, setPrivacy] = useState(false);
  const [preview, setPreview] = useState<ImpactImportInput | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [templateId, setTemplateId] = useState<ImpactTemplate['id'] | ''>('');
  const [templateConfirmed, setTemplateConfirmed] = useState(false);
  const key = ['project-impact', groupId, userId, projectId, sessionRevision] as const;
  const q = new URLSearchParams({ projectId: String(projectId), page: String(page) });
  if (selected) q.set('importId', selected);
  const query = useQuery({
    queryKey: [...key, page, selected],
    queryFn: () => api.get<ImpactPage>('/projects/impact?' + q),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: (input: ImpactAction) => api.post('/projects/impact', input),
    onSuccess: async (_, input) => {
      setMessage(
        input.action === 'indicator'
          ? 'Indicator definition saved.'
          : input.action === 'stage'
            ? 'Import staged. A second officer must review it.'
            : input.action === 'template'
              ? 'Template definitions registered. No observations, targets or permissions changed.'
              : 'Import review recorded.',
      );
      if (input.action === 'indicator') setFormKey((n) => n + 1);
      if (input.action === 'template') setTemplateConfirmed(false);
      if (input.action === 'stage') {
        setPreview(null);
        setJson('');
        setPrivacy(false);
        setSelected(undefined);
        setPage(1);
      }
      await qc.invalidateQueries({ queryKey: key });
    },
  });
  function createIndicator(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage('');
    const f = new FormData(e.currentTarget);
    const p = ImpactIndicatorSchema.safeParse({
      code: f.get('code'),
      version: Number(f.get('version')),
      name: f.get('name'),
      definition: f.get('definition'),
      unit: f.get('unit'),
      cadence: f.get('cadence'),
      aggregation: f.get('aggregation'),
      target: f.get('target') || null,
      ownerLabel: f.get('ownerLabel'),
    });
    if (!p.success) {
      setMessage(p.error.issues[0]?.message ?? 'Check the indicator.');
      return;
    }
    save.mutate({ action: 'indicator', projectId, indicator: p.data });
  }
  function previewBatch() {
    setMessage('');
    setPreview(null);
    if (!privacy) {
      setMessage('Confirm that the payload contains aggregate observations and public-place references only.');
      return;
    }
    try {
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setMessage('Use a JSON object.');
        return;
      }
      const p = ImpactImportSchema.safeParse({ ...parsed, privacyReviewed: true });
      if (!p.success) {
        setMessage(
          p.error.issues
            .map((x) => x.path.join('.') + ': ' + x.message)
            .slice(0, 4)
            .join(' | '),
        );
        return;
      }
      const defs = query.data?.indicators ?? [];
      if (
        p.data.values.some((v) => !defs.some((i) => i.code === v.indicatorCode && i.version === v.indicatorVersion))
      ) {
        setMessage('An indicator code/version in this batch is not registered. Add the definition first.');
        return;
      }
      setPreview(p.data);
      setMessage('Preview validated. Nothing has been recorded yet.');
    } catch {
      setMessage('Invalid JSON. Start with the example or use a prepared aggregate import.');
    }
  }
  async function readImportFile(file: File | undefined) {
    resetPreview();
    setPrivacy(false);
    if (!file) return;
    if (file.size > 350000) {
      setMessage('Choose an aggregate file under 350 KB.');
      return;
    }
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        if (!sourceLabel.trim() || !sourceVersion.trim()) {
          setMessage('Enter the source name and source version before loading CSV.');
          return;
        }
        const { parse } = await import('csv-parse/browser/esm/sync');
        const values = impactRowsFromCsv(parse(text, { bom: true, skip_empty_lines: true, trim: true }));
        setJson(JSON.stringify({ sourceLabel, sourceVersion, privacyReviewed: false, values, locations: [] }, null, 2));
      } else if (file.name.toLowerCase().endsWith('.json')) {
        setJson(JSON.stringify(JSON.parse(text), null, 2));
      } else {
        setMessage('Use the aggregate CSV format or a prepared JSON batch.');
        return;
      }
      setMessage('File opened locally. Confirm privacy and validate the preview before staging.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Invalid aggregate import file.');
    }
  }
  function resetPreview() {
    setPreview(null);
    setMessage('');
  }
  const data = query.isError || query.isFetching || query.isPaused ? undefined : query.data,
    batch = data?.imports.find((i) => i.id === data.selectedImportId);
  const template = IMPACT_TEMPLATES.find((item) => item.id === templateId);
  const templatePlan = data && template ? planImpactTemplate(template, data.indicators) : [];
  const hasConflict = templatePlan.some((row) => row.status === 'conflict');
  const missingCount = templatePlan.filter((row) => row.status === 'missing').length;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Project Impact"
        description={data?.project.name ?? 'Private pilot: aggregate indicators and reviewable source imports.'}
        actions={
          <Button variant="outline" asChild>
            <Link href="/projects">Back to projects</Link>
          </Button>
        }
      />
      {(query.isPending || query.isFetching || query.isPaused) && <p role="status">Checking current project access…</p>}
      {query.isError && (
        <div role="alert" className="space-y-2">
          <p>{getErrorMessage(query.error)}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {data && !query.isError && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Private project evidence</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                Import aggregate values and public-place references, never names, national IDs, phones, individual
                incomes or residential GPS. The privacy attestation is not beneficiary consent for publishing
                identifiable data.
              </p>
              <p>
                Two different officers are required to stage and review data. A pending import must not be treated as an
                approved report. No grant payments, public sharing or integrations are enabled in this pilot.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Project onboarding</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Choose a reusable starter template for this existing project, or define your own measures. No sample
                observations, locations, committed targets, grants or sharing permissions are created.
              </p>
              <div>
                <Label htmlFor="impact-template">Reporting template</Label>
                <select
                  id="impact-template"
                  className={selectClass}
                  value={templateId}
                  disabled={save.isPending}
                  onChange={(event) => {
                    const selected = IMPACT_TEMPLATES.find((item) => item.id === event.target.value);
                    setTemplateId(selected?.id ?? '');
                    setTemplateConfirmed(false);
                    setMessage('');
                  }}
                >
                  <option value="">Select a template (or use custom definitions)</option>
                  {IMPACT_TEMPLATES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} v{item.version}
                    </option>
                  ))}
                </select>
              </div>
              {template && (
                <div className="space-y-3">
                  <p className="text-sm">{template.description}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th>Measure / definition</th>
                          <th>Unit / aggregation</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {templatePlan.map(({ definition, status }) => (
                          <tr key={definition.code} className="border-t align-top">
                            <td className="py-2">
                              <p className="font-medium">{definition.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {definition.code} v{definition.version} · {definition.definition}
                              </p>
                            </td>
                            <td>
                              {definition.unit} / {definition.aggregation}
                            </td>
                            <td>
                              {status === 'missing'
                                ? 'Ready to add'
                                : status === 'present'
                                  ? 'Already registered'
                                  : 'Conflicting definition'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="space-y-1">
                    <Button variant="outline" asChild>
                      <a
                        download={template.id + '-reporting-starter-v' + template.version + '.csv'}
                        href={'data:text/csv;charset=utf-8,' + encodeURIComponent(impactTemplateStarterCsv(template))}
                      >
                        Download blank reporting CSV
                      </a>
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Fill the reporting dates and source reference for each measure you report. Leave a missing
                      measurement blank rather than inventing a zero; remove rows not applicable to the period.
                    </p>
                  </div>
                  {hasConflict ? (
                    <p role="alert" className="text-sm">
                      An existing definition differs or has a newer version. Nothing will be added or overwritten.
                      Review definitions with your reporting officer.
                    </p>
                  ) : missingCount > 0 ? (
                    <>
                      <label className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={templateConfirmed}
                          onChange={(event) => setTemplateConfirmed(event.target.checked)}
                          disabled={save.isPending}
                        />
                        I reviewed the definitions and confirm they are suitable for this project.
                      </label>
                      <Button
                        disabled={!templateConfirmed || save.isPending}
                        onClick={() =>
                          save.mutate({
                            action: 'template',
                            projectId,
                            templateId: template.id,
                            templateVersion: template.version,
                            confirmDefinitionsOnly: true,
                          })
                        }
                      >
                        Register {missingCount} missing definition{missingCount === 1 ? '' : 's'}
                      </Button>
                    </>
                  ) : (
                    <p role="status" className="text-sm">
                      All template definitions are registered. Continue with a reviewed aggregate source.
                    </p>
                  )}
                </div>
              )}
              {save.isError && save.variables?.action === 'template' && (
                <p role="alert" className="text-sm text-destructive">
                  {getErrorMessage(save.error)}
                </p>
              )}
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>Choose and review definitions; unconfirmed targets stay blank.</li>
                <li>Prepare aggregate CSV/JSON with source and reporting periods; leave missing measurements blank.</li>
                <li>Stage the privacy-reviewed source for a different active officer to review.</li>
                <li>
                  Review the approved internal report; publication and partner sharing remain separately controlled.
                </li>
              </ol>
            </CardContent>
          </Card>
          <ProjectImpactReport
            groupId={groupId}
            userId={userId}
            projectId={projectId}
            sessionRevision={sessionRevision}
            canStage={canStage}
          />
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Indicator definitions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Define each measure, unit, cadence, version, target and responsible role. Use non-additive for a
                  population or a percentage; do not sum repeated counts.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left">
                        <th>Code / version</th>
                        <th>Measure</th>
                        <th>Unit</th>
                        <th>Aggregation</th>
                        <th>Target</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.indicators.map((i) => (
                        <tr className="border-t" key={i.id}>
                          <td className="py-2">
                            {i.code} v{i.version}
                          </td>
                          <td title={i.definition}>{i.name}</td>
                          <td>{i.unit}</td>
                          <td>{i.aggregation}</td>
                          <td>{i.target ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.indicators.length === 0 && <p className="text-sm text-muted-foreground">No definitions yet.</p>}
                <form key={formKey} onSubmit={createIndicator} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="impact-code">Code</Label>
                      <Input name="code" id="impact-code" placeholder="demo_sales" required maxLength={50} />
                    </div>
                    <div>
                      <Label htmlFor="impact-version">Version</Label>
                      <Input
                        name="version"
                        id="impact-version"
                        type="number"
                        min={1}
                        max={10000}
                        step={1}
                        defaultValue={1}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="impact-name">Name</Label>
                      <Input name="name" id="impact-name" required maxLength={120} />
                    </div>
                    <div>
                      <Label htmlFor="impact-unit">Unit</Label>
                      <Input name="unit" id="impact-unit" placeholder="KES, litres, records" required maxLength={40} />
                    </div>
                    <div>
                      <Label htmlFor="impact-cadence">Cadence</Label>
                      <select name="cadence" id="impact-cadence" className={selectClass} defaultValue="monthly">
                        {['weekly', 'monthly', 'quarterly', 'annual', 'custom'].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="impact-aggregation">Aggregation</Label>
                      <select
                        name="aggregation"
                        id="impact-aggregation"
                        className={selectClass}
                        defaultValue="non_additive"
                      >
                        {['sum', 'latest', 'non_additive'].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="impact-target">Target (optional)</Label>
                      <Input name="target" id="impact-target" inputMode="decimal" placeholder="Unconfirmed = blank" />
                    </div>
                    <div>
                      <Label htmlFor="impact-owner">Responsible role</Label>
                      <Input
                        name="ownerLabel"
                        id="impact-owner"
                        placeholder="Project officer"
                        maxLength={80}
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="impact-definition">Definition</Label>
                    <Textarea
                      name="definition"
                      id="impact-definition"
                      required
                      maxLength={500}
                      placeholder="Definition, scope and denominator where relevant"
                    />
                  </div>
                  <Button disabled={save.isPending} type="submit">
                    Save new definition
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Stage a source import</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Use a prepared JSON batch, up to 250 observations and 50 public references. A real zero is a decimal
                  string; use null for missing data. No raw spreadsheets or identifiable records.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setJson(JSON.stringify(sample, null, 2));
                    setPrivacy(false);
                    resetPreview();
                  }}
                >
                  Load fictional example
                </Button>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="impact-source-label">CSV source label</Label>
                    <Input
                      id="impact-source-label"
                      value={sourceLabel}
                      onChange={(e) => setSourceLabel(e.target.value)}
                      maxLength={160}
                    />
                  </div>
                  <div>
                    <Label htmlFor="impact-source-version">CSV source version</Label>
                    <Input
                      id="impact-source-version"
                      value={sourceVersion}
                      onChange={(e) => setSourceVersion(e.target.value)}
                      maxLength={80}
                    />
                  </div>
                </div>
                <Label htmlFor="impact-file">Open prepared aggregate CSV or JSON (local preview)</Label>
                <Input
                  id="impact-file"
                  type="file"
                  accept=".csv,.json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void readImportFile(file);
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  CSV headers: indicator_code, indicator_version, period_start, period_end, value, source_ref. All other
                  columns are rejected.
                </p>
                <Label htmlFor="impact-json">Aggregate batch JSON</Label>
                <Textarea
                  id="impact-json"
                  className="min-h-44 font-mono text-xs"
                  value={json}
                  maxLength={350000}
                  onChange={(e) => {
                    setJson(e.target.value);
                    resetPreview();
                  }}
                />
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={privacy}
                    onChange={(e) => {
                      setPrivacy(e.target.checked);
                      resetPreview();
                    }}
                  />{' '}
                  I reviewed the payload: aggregate values and public references only, with no person-level identifiers
                  or sensitive details.
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={previewBatch} disabled={!json.trim() || save.isPending}>
                    Validate preview
                  </Button>
                  <Button
                    onClick={() => preview && save.mutate({ action: 'stage', projectId, batch: preview })}
                    disabled={!preview || save.isPending}
                  >
                    Stage for review
                  </Button>
                </div>
                {preview && (
                  <div className="rounded-md border p-3 text-sm">
                    <b>
                      {preview.sourceLabel} / {preview.sourceVersion}
                    </b>
                    <p>
                      {preview.values.length} observation rows, {preview.locations.length} public-location references;{' '}
                      {preview.values.filter((v) => v.value === null).length} missing values.
                    </p>
                    <p>Awaiting your staging action. Not published.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Source import review</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.imports.length === 0 && <p className="text-sm text-muted-foreground">No imports staged.</p>}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left">
                      <th>Source / version</th>
                      <th>State</th>
                      <th>Rows / locations</th>
                      <th>Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.imports.map((i) => (
                      <tr key={i.id} className="border-t">
                        <td className="py-2">
                          <Button variant="link" onClick={() => setSelected(i.id)}>
                            {i.sourceLabel} / {i.sourceVersion}
                          </Button>
                        </td>
                        <td>{i.status}</td>
                        <td>
                          {i.valueCount} / {i.locationCount}
                        </td>
                        <td>
                          {i.status === 'pending' && i.createdBy === userId
                            ? 'Second officer required'
                            : (i.reviewedAt ?? 'Pending')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-3 items-center">
                <Button
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => {
                    setSelected(undefined);
                    setPage((n) => n - 1);
                  }}
                >
                  Previous
                </Button>
                <span>Page {page}</span>
                <Button
                  variant="outline"
                  disabled={!data.hasNext}
                  onClick={() => {
                    setSelected(undefined);
                    setPage((n) => n + 1);
                  }}
                >
                  Next
                </Button>
              </div>
              {batch && (
                <section className="space-y-3 border-t pt-4">
                  <h3 className="font-semibold">
                    {batch.sourceLabel} / {batch.sourceVersion} — {batch.status}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    This is the selected source batch only.{' '}
                    {batch.status === 'approved'
                      ? 'Reviewed for internal reporting, not published publicly.'
                      : 'Not an approved result. Review its source and definitions before approval.'}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th>Measure / version</th>
                          <th>Reporting period</th>
                          <th>Value</th>
                          <th>Evidence reference</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.values.map((v) => {
                          const i = data.indicators.find((x) => x.id === v.indicatorId);
                          return (
                            <tr className="border-t" key={v.id}>
                              <td className="py-2">
                                {i?.name ?? 'Unknown'} v{i?.version ?? '—'}
                              </td>
                              <td>
                                {v.periodStart} to {v.periodEnd}
                              </td>
                              <td>
                                {v.value === null ? 'Missing' : v.value} {i?.unit}
                              </td>
                              <td>{v.sourceRef}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th>Public location reference</th>
                          <th>Approx. latitude / longitude</th>
                          <th>Precision / confidence</th>
                          <th>Source</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.locations.map((l) => (
                          <tr key={l.id} className="border-t">
                            <td className="py-2">
                              {l.label} · {l.region}
                            </td>
                            <td>
                              {l.latitude.toFixed(3)} / {l.longitude.toFixed(3)}
                            </td>
                            <td>
                              {l.precision} / {l.confidence}
                            </td>
                            <td>
                              <a className="underline" href={l.publicSourceUrl} target="_blank" rel="noreferrer">
                                Public reference
                              </a>{' '}
                              · {l.sourceRef}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {batch.status === 'pending' && batch.createdBy !== userId && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({ action: 'review', projectId, importId: batch.id, decision: 'approved' })
                        }
                      >
                        Approve internal data
                      </Button>
                      <Button
                        variant="outline"
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate({ action: 'review', projectId, importId: batch.id, decision: 'rejected' })
                        }
                      >
                        Reject import
                      </Button>
                    </div>
                  )}
                </section>
              )}
            </CardContent>
          </Card>
        </>
      )}
      {message && (
        <p className="text-sm" role="status">
          {message}
        </p>
      )}
      {save.isError && save.variables?.action !== 'template' && (
        <p role="alert" className="text-destructive">
          {getErrorMessage(save.error)}
        </p>
      )}
    </div>
  );
}
