'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/context';
import {
  Panel,
  Metrics,
  Feedback,
  Field,
  kes,
  when,
  useCommand,
  selectStyle,
  type Command,
} from '@/components/communications/common';
import { Rollout, type GroupStatus } from '@/components/communications/readiness';
import { Disputes } from '@/components/communications/disputes';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { simulateWhatsAppUsage, kenyaLaunchSimulation } from '@/lib/messaging/whatsapp-cost-simulation';

type Report = {
  groups: GroupStatus[];
  rollout: string;
  totals: Record<string, string>;
  breakdown: {
    version: string;
    category: string;
    messages: string;
    charged: string;
    released: string;
    failed: string;
    review: string;
  }[];
  templates: {
    id: string;
    group_id: string;
    name: string;
    category: string;
    version: number;
    language: string;
    verified_at: string;
  }[];
  prices: { id: string; version: string; market: string; category: string; expires_at: string }[];
  exceptions: { id: string; kind: string; created_at: string }[];
  unlinkedInbound: { kind: string; received_at: string }[];
  approvals: { id: string; kind: string; reason: string; cents: string; requested_by: string; wallet_id: string }[];
  wallets: { id: string; status: string; available: string; reserved: string }[];
};
export default function Page() {
  const { user } = useAuth();
  const scope = 'platform:' + user?.id;
  const command = useCommand(scope, '/communications', true);
  const {
    data: d,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['communications', scope, 'report'],
    queryFn: () => adminApi.get<Report>('/communications/overview'),
    retry: false,
  });
  const t = d?.totals;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Communications revenue"
        description="Current month in East Africa Time. Revenue excludes tax. Delivery costs are estimates."
      />
      {isLoading && <p role="status">Loading financial report…</p>}
      {error && <p role="alert">{error.message}</p>}
      {d && t && (
        <>
          <Metrics
            items={{
              'Net top-ups': kes(t.funding),
              'Prepaid liability': kes(t.liability),
              'Open holds': kes(t.held),
              Tax: kes(t.tax),
              'Net revenue': kes(t.revenue, 3),
              'Estimated cost': kes(t.cost, 3),
              'Gross profit': kes(t.profit, 3),
              'Gross margin': t.margin == null ? '—' : t.margin + '%',
            }}
          />
          <Rollout groups={d.groups} mode={d.rollout} />
          <Disputes scope={scope} />
          <Panel title="WhatsApp activity">
            {!d.breakdown.length && <p>No activity this month.</p>}
            {d.breakdown.map((r) => (
              <p key={r.version}>
                {r.category} · {r.version} · {r.messages} messages · {r.charged} charged · {r.released} released ·{' '}
                {r.failed} failed · {r.review} under review
              </p>
            ))}
          </Panel>
          <div className="grid gap-5 xl:grid-cols-2">
            <Panel title="Reconciliation">
              <p>{t.discrepancies} wallet discrepancies</p>
              <p>{t.inbound_unmatched} unlinked inbound WhatsApp events</p>
              {!!d.unlinkedInbound.length && (
                <div>
                  <p className="text-sm text-muted-foreground">
                    Most recent 20. No phone numbers or message content shown.
                  </p>
                  <ul aria-label="Recent unlinked WhatsApp events">
                    {d.unlinkedInbound.map((event, index) => (
                      <li key={`${event.received_at}-${event.kind}-${index}`}>
                        {when(event.received_at)} · {event.kind}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {!d.exceptions.length && <p>No pending exceptions.</p>}
              {d.exceptions.map((r) => (
                <p key={r.id} className="break-all">
                  {when(r.created_at)} · {r.kind} · {r.id}
                  {r.kind === 'payment' && (
                    <Button
                      variant="outline"
                      disabled={command.isPending}
                      onClick={() => command.mutate({ action: 'reconcile', body: { id: r.id } })}
                    >
                      Recheck payment
                    </Button>
                  )}
                </p>
              ))}
            </Panel>
            <Panel title="Adjustment approvals">
              {!d.approvals.length && <p>No requests pending.</p>}
              {d.approvals.map((a) => (
                <div key={a.id} className="space-y-2 break-words border-b pb-3">
                  <p>
                    {a.kind} · {kes(a.cents)} · {a.wallet_id}
                  </p>
                  <p>{a.reason}</p>
                  <Button
                    disabled={command.isPending || user?.id === a.requested_by}
                    onClick={() => command.mutate({ action: 'approve', body: { id: a.id } })}
                  >
                    Approve {a.kind}
                  </Button>
                </div>
              ))}
              <Feedback command={command} />
            </Panel>
            <Panel title="Recent wallets">
              <div className="max-h-72 space-y-3 overflow-auto">
                {d.wallets.map((w) => (
                  <div key={w.id} className="break-all">
                    <strong>
                      {kes(w.available)} available · {kes(w.reserved)} held
                    </strong>
                    <p>
                      {w.id} · {w.status}
                    </p>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel title="Price versions">
              {!d.prices.length && <p>No verified rates registered.</p>}
              {d.prices.map((p) => (
                <p key={p.id}>
                  {p.market} · {p.category} · {p.version} · expires {when(p.expires_at)}
                </p>
              ))}
            </Panel>
          </div>
          <TemplateRegistry groups={d.groups} command={command} templates={d.templates} />
          <RateForm command={command} />
          <Panel title="Request an adjustment">
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const f = Object.fromEntries(new FormData(e.currentTarget));
                command.mutate({
                  action: 'adjustments',
                  body: {
                    kind: f.kind,
                    reason: f.reason,
                    [f.kind === 'release' ? 'intentId' : 'entryId']: f.reference,
                  },
                });
              }}
            >
              <label>
                Action
                <select name="kind" className={selectStyle}>
                  <option value="release">Release unresolved hold</option>
                  <option value="reverse">Reverse charge</option>
                  <option value="refund">Record confirmed refund</option>
                </select>
              </label>
              <Field label="Original ledger ID or hold intent ID" name="reference" />
              <Field name="reason" label="Reason and evidence reference" />
              <Button type="submit" disabled={command.isPending}>
                Submit for separate approval
              </Button>
            </form>
            <Feedback command={command} />
          </Panel>
        </>
      )}
      <Simulation />
    </div>
  );
}
function RateForm({ command }: { command: Command }) {
  return (
    <Panel title="Publish a verified Kenya price">
      <p>Use the provider rate card and approved exchange rate. A new version only affects new quotes.</p>
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          command.mutate({
            action: 'prices',
            body: {
              version: f.version,
              category: f.category,
              organizationId: f.organizationId || undefined,
              minimumQuantity: Number(f.quantity),
              effectiveAt: new Date(f.start + ':00+03:00').toISOString(),
              expiresAt: new Date(f.end + ':00+03:00').toISOString(),
              verified: true,
              rules: {
                currency: 'USD',
                source: f.source,
                fxVersion: f.fxVersion,
                providerMicros: Number(f.cost),
                kesMicrosPerUnit: Number(f.fx),
                method: f.method,
                value: Number(f.value),
                maximumCents: Number(f.max),
                minimumCents: Number(f.min),
                directMills: Number(f.direct),
                taxBps: Number(f.tax),
              },
            },
          });
        }}
      >
        <Field label="Version" name="version" />
        <label>
          Category
          <select name="category" className={selectStyle}>
            {['utility', 'authentication', 'marketing', 'service'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <Field label="Organization ID (optional)" name="organizationId" required={false} />
        <Field label="Minimum quantity" name="quantity" type="number" defaultValue={1} />
        <Field label="Effective from (EAT)" name="start" type="datetime-local" />
        <Field label="Expires (EAT)" name="end" type="datetime-local" />
        <Field label="Provider cost (millionths of USD)" name="cost" type="number" />
        <Field label="KES per USD × 1,000,000" name="fx" type="number" />
        <Field label="Exchange rate version" name="fxVersion" />
        <Field label="Direct costs (thousandths of KES)" name="direct" type="number" defaultValue={0} />
        <label>
          Pricing method
          <select name="method" className={selectStyle}>
            {['fixed_price', 'fixed_markup', 'percentage_markup', 'target_margin'].map((m) => (
              <option key={m} value={m}>
                {m.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <Field label="Price or markup (cents), rate (basis points)" name="value" type="number" />
        <Field label="Tax (basis points)" name="tax" type="number" />
        <Field label="Net floor (cents)" name="min" type="number" />
        <Field label="Maximum including tax (cents)" name="max" type="number" />
        <Field label="Rate card reference" name="source" />
        <label>
          <input type="checkbox" required /> I verified the provider terms, tax and price.
        </label>
        <Button type="submit" disabled={command.isPending}>
          Publish new version
        </Button>
      </form>
      <Feedback command={command} />
    </Panel>
  );
}
function Simulation() {
  const [groups, setGroups] = useState('500');
  const count = /^\d{1,6}$/.test(groups) ? BigInt(groups) : 0n;
  const s = simulateWhatsAppUsage(kenyaLaunchSimulation, [
    { category: 'utility', count: 300n * count, outcome: 'billable' },
    { category: 'authentication', count: 30n * count, outcome: 'billable' },
    { category: 'marketing', count: 10n * count, outcome: 'billable' },
  ]);
  return (
    <Panel title="Illustrative monthly projection">
      <p>
        Simulation only. Each group sends 300 utility, 30 authentication and 10 marketing messages at indicative Kenya
        rates.
      </p>
      <label className="block">
        Active groups
        <input
          className={selectStyle}
          type="number"
          min={0}
          max={999999}
          value={groups}
          onChange={(e) => setGroups(e.target.value)}
        />
      </label>
      <Metrics
        items={{
          Revenue: kes(s.revenueMills, 3),
          Cost: kes(s.providerCostMills, 3),
          Profit: kes(s.grossProfitMills, 3),
          'Annual profit': kes(s.grossProfitMills * 12n, 3),
        }}
      />
    </Panel>
  );
}
function TemplateRegistry({
  command,
  templates,
  groups,
}: {
  command: Command;
  templates: Report['templates'];
  groups: GroupStatus[];
}) {
  const eligible = groups.filter((g) => g.eligible);
  return (
    <Panel title="Approved WhatsApp templates">
      <details>
        <summary className="cursor-pointer font-medium">Register a provider-approved version</summary>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const target = data.get('groupId');
            data.delete('groupId');
            const fields = Object.fromEntries(data);
            command.mutate(
              {
                action: 'templates',
                body: {
                  ...fields,
                  ...(target === 'all' ? { groupIds: eligible.map((g) => g.id) } : { groupId: target }),
                  verified: true,
                  version: Number(fields.version),
                  variables: String(fields.variables)
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                },
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label>
            Eligible groups
            <select required className={selectStyle} name="groupId" defaultValue="">
              <option value="" disabled>
                Choose where to register
              </option>
              {eligible.length > 1 && eligible.length <= 500 && (
                <option value="all">All {eligible.length} eligible groups</option>
              )}
              {eligible.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <Field label="Provider template ID" name="providerId" />
          <Field label="Exact template name" name="name" />
          <Field label="Language code" name="language" />
          <Field label="Version number" type="number" name="version" />
          <label>
            Approved category
            <select name="category" className={selectStyle}>
              {['utility', 'marketing'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <Field label="Approved business purpose" name="purpose" />
          <Field label="Variable names in order, separated by commas" name="variables" required={false} />
          <label className="sm:col-span-2">
            Approved body with numbered placeholders
            <textarea className={selectStyle} name="body" required maxLength={1024} />
          </label>
          <label>
            <input type="checkbox" required /> I verified this body, category and language against the approved template
            for the configured sender.
          </label>
          <Button type="submit" disabled={command.isPending}>
            Register template
          </Button>
        </form>
      </details>
      <Feedback command={command} />
      <div className="max-h-72 space-y-3 overflow-auto">
        {templates.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="break-all">
              <strong>
                {t.name} · v{t.version} · {t.category} · {t.language}
              </strong>
              <p>
                {groups.find((g) => g.id === t.group_id)?.name ?? t.group_id} · verified {when(t.verified_at)}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={command.isPending}
              onClick={() => command.mutate({ action: 'archive', body: { id: t.id } })}
            >
              Archive
            </Button>
          </div>
        ))}
      </div>
    </Panel>
  );
}
