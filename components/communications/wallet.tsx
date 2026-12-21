'use client';
import { WhatsAppPreferences, usePreferences } from './preferences';
import { Setup, type GroupStatus } from './readiness';
import { RecipientPicker } from './recipient-picker';
import { Statement } from './statement';
import { type CampaignParameter, nameFields, fieldLabels, previewTemplate } from '@/lib/communications/merge-fields';
import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { adminApi, api } from '@/lib/api/client';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/shared/page-header';
import { Panel, Metrics, Feedback, Field, kes, when, useCommand, selectStyle, type Command } from './common';
import type { controls } from '@/lib/communications/controls';

type Flags = ReturnType<typeof controls>;
type Data = {
  readiness?: GroupStatus;
  wallet: {
    available: string;
    reserved: string;
    promotional: string;
    status: string;
    threshold: string;
    preferred: string;
    daily_limit: string | null;
    monthly_limit: string | null;
  };
  stats: { spent: string; delivered: string; failed: string; queued: string; review: string };
  sms?: { sms_credits: number; sms_allowance_used: number };
  flags: Flags;
  draft?: { template_id: string; member_ids: string[]; parameters: CampaignParameter[] };
  templates: {
    id: string;
    name: string;
    language: string;
    body: string;
    variables: string[];
    category: string;
    version: number;
  }[];
  payments: { id: string; created_at: string; state: string; receipt: string | null; cents: string }[];
  sponsors: {
    id: string;
    sponsor: string;
    beneficiary: string;
    category: string;
    ends_at: string;
    remaining: string;
  }[];
  campaigns: {
    id: string;
    name: string;
    quantity: number;
    queued: string;
    released: string;
    charged: string;
    created_at: string;
    scheduled_at: string | null;
  }[];
};
type Quote = {
  id: string;
  selected: number;
  quantity: number;
  reasons: Record<string, number>;
  unit: string;
  tax: string;
  total: string;
  category: string;
  template: string;
  version: string;
  payer: string;
  shortfall: string;
  projected: string | null;
  overBudget: boolean;
  funded: boolean;
  expires_at: string;
};
const categories = ['utility', 'authentication', 'marketing'];
const pending = (s: string) => ['initiated', 'processing', 'pending', 'confirmed'].includes(s);

export function WalletPage({ organization = false }: { organization?: boolean }) {
  const { user } = useAuth();
  const scope = user?.id + ':' + (isTenantUser(user) ? user.groupId : user?.organizationId);
  if (organization && (isTenantUser(user) || !user?.organizationId)) {
    return <p role="status">Select an organization before opening its communications wallet.</p>;
  }
  return <Account key={scope} scope={scope} organization={organization} />;
}
function Account({ organization, scope }: { organization: boolean; scope: string }) {
  const base = organization ? '/organization/communications' : '/communications';
  const command = useCommand(scope, base, organization);
  const prefs = usePreferences(scope, !organization);
  const p = prefs.data;
  const wallet = useQuery({
    queryKey: ['communications', scope, 'wallet'],
    queryFn: () => (organization ? adminApi : api).get<Data>(base + '/wallet'),
    enabled: organization || !!(p?.flags.wallet && p.canView),
    retry: false,
    refetchInterval: (q) => (q.state.data?.payments.some((row) => pending(row.state)) ? 8000 : false),
  });
  const d = wallet.data;
  const error = prefs.error || wallet.error;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Communications"
        description={
          organization
            ? 'Manage sponsorships and prepaid spending.'
            : 'Manage your WhatsApp preferences and prepaid messaging.'
        }
      />
      {error && (
        <p role="alert">
          {error.message}{' '}
          <Button variant="outline" onClick={() => void (prefs.error ? prefs : wallet).refetch()}>
            Retry
          </Button>
        </p>
      )}
      {(prefs.isLoading || wallet.isLoading) && <p role="status">Loading communications…</p>}
      <Feedback command={command} />
      {p && !p.flags.wallet && (
        <p className="rounded-lg border p-4">
          Prepaid messaging is unavailable for this group. Existing SMS credits remain separate.
        </p>
      )}
      {d?.readiness && <Setup group={d.readiness} />}
      {p && <WhatsAppPreferences p={p} command={command} />}
      {d && (
        <>
          <Metrics
            items={{
              Available: kes(d.wallet.available),
              Reserved: kes(d.wallet.reserved),
              Promotional: kes(d.wallet.promotional),
              'Spent this month': kes(d.stats.spent),
            }}
          />
          <div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
            <span>Wallet · {d.wallet.status.replaceAll('_', ' ')}</span>
            <span>{d.stats.delivered} delivered</span>
            <span>{d.stats.queued} queued</span>
            <span>{d.stats.failed} failed</span>
            <span>{d.stats.review} in review</span>
            {d.sms && (
              <span>
                SMS · {d.sms.sms_allowance_used} allowance used · {d.sms.sms_credits} credits
              </span>
            )}
          </div>
          {d.flags.topups && BigInt(d.wallet.available) <= BigInt(d.wallet.threshold) && (
            <p className="rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950">
              {d.wallet.status === 'pending_activation'
                ? 'Activate WhatsApp messaging with your first confirmed top-up.'
                : 'Your balance is low.'}{' '}
              Minimum top-up is KES {d.flags.min}. No activation fee.
            </p>
          )}
          <div className="grid gap-5 xl:grid-cols-2">
            <Funding d={d} command={command} />
            <Panel title="Payment history">
              {!d.payments.length && <p>No top-ups yet.</p>}
              <div className="max-h-80 overflow-auto" aria-live="polite">
                {d.payments.map((row) => (
                  <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b py-3">
                    <span>
                      {when(row.created_at)} · {kes(row.cents)}
                    </span>
                    <strong>
                      {row.state === 'closed_uncredited'
                        ? 'Review closed · No wallet credit'
                        : row.state.replaceAll('_', ' ')}{' '}
                      {row.receipt}
                    </strong>
                  </div>
                ))}
              </div>
              <Button variant="outline" onClick={() => void wallet.refetch()}>
                Refresh balance
              </Button>
            </Panel>
          </div>
          {p?.canSend && <Composer d={d} command={command} scope={scope} />}
          {organization && d.flags.sponsorship && <Sponsors d={d} command={command} />}
          {!!d.campaigns.length && (
            <Panel title="Recent campaigns">
              {d.campaigns.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <span>
                    {c.name} · {when(c.scheduled_at || c.created_at)} · {c.quantity} recipients · {c.charged} charged ·{' '}
                    {c.released} released
                  </span>
                  {p?.canSend && Number(c.queued) > 0 && (
                    <Button
                      disabled={command.isPending}
                      variant="outline"
                      onClick={() => command.mutate({ action: 'cancel', body: { quoteId: c.id } })}
                    >
                      Cancel {c.queued} queued
                    </Button>
                  )}
                </div>
              ))}
            </Panel>
          )}
          {(organization || p?.canBudget) && (
            <div className="grid gap-5 xl:grid-cols-2">
              <Limits d={d} command={command} />
              <Statement scope={scope} organization={organization} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
type Section = { d: Data; command: Command };
function Funding({ d, command }: Section) {
  const [amount, setAmount] = useState(String(BigInt(d.wallet.preferred) / 100n));
  const [phone, setPhone] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [key, setKey] = useState('');
  const blocked = d.payments.some((p) => pending(p.state) || p.state === 'reconciliation_required');
  return (
    <Panel title="Top up with M-Pesa">
      {!d.flags.topups ? (
        <p>Payment prompts are disabled.</p>
      ) : blocked ? (
        <p role="status">A payment is pending or needs review. Check payment history before trying again.</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!confirm) {
              setConfirm(true);
              setKey(crypto.randomUUID());
              return;
            }
            command.mutate(
              { action: 'topups', body: { kes: Number(amount), phone, requestId: key } },
              {
                onSuccess: () => {
                  setConfirm(false);
                  setPhone('');
                },
              },
            );
          }}
        >
          <fieldset className="space-y-3" disabled={confirm}>
            <div className="flex flex-wrap gap-2">
              {[100, 250, 500, 1000, 2500, 5000]
                .filter((a) => a >= d.flags.min && a <= d.flags.max)
                .map((a) => (
                  <Button
                    key={a}
                    size="sm"
                    type="button"
                    variant={amount === String(a) ? 'default' : 'outline'}
                    onClick={() => setAmount(String(a))}
                  >
                    {a}
                  </Button>
                ))}
            </div>
            <label className="block">
              Amount in KES
              <Input
                type="number"
                required
                min={d.flags.min}
                max={d.flags.max}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label className="block">
              M-Pesa phone
              <Input
                type="tel"
                required
                placeholder="07… or 01…"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
          </fieldset>
          {confirm && (
            <p>
              Request KES {amount} from the phone ending in {phone.slice(-4)}. Approve only on your phone. Never share
              your PIN.
            </p>
          )}
          <Button type="submit" disabled={command.isPending}>
            {confirm ? 'Request M-Pesa prompt' : 'Review top-up'}
          </Button>{' '}
          {confirm && (
            <Button disabled={command.isPending} type="button" variant="outline" onClick={() => setConfirm(false)}>
              Edit
            </Button>
          )}
          <Feedback command={command} />
        </form>
      )}
    </Panel>
  );
}

function Limits({ d, command }: Section) {
  const w = d.wallet;
  return (
    <Panel title="Spending limits">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const body = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, Number(v) * 100]));
          command.mutate({ action: 'budget', body });
        }}
      >
        {Object.entries({
          daily: w.daily_limit,
          monthly: w.monthly_limit,
          threshold: w.threshold,
          preferred: w.preferred,
        }).map(([k, v]) => (
          <Field
            key={k}
            label={k[0].toUpperCase() + k.slice(1) + ' (KES)'}
            type="number"
            name={k}
            defaultValue={v == null ? undefined : Number(v) / 100}
          />
        ))}
        <Button type="submit" disabled={command.isPending}>
          Save limits
        </Button>
      </form>
      <p>Zero blocks new spending for that period. Times use East Africa Time.</p>
    </Panel>
  );
}

function Sponsors({ d, command }: Section) {
  return (
    <Panel title="Group sponsorship">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          command.mutate({
            action: 'sponsors',
            body: {
              ...f,
              programId: f.programId || undefined,
              monthly: Number(f.monthly) * 100,
              recipients: Number(f.recipients),
              ends: new Date(f.ends + 'T20:59:59Z').toISOString(),
              priority: 0,
              roles: ['chairperson', 'secretary'],
            },
          });
        }}
      >
        <Field label="Approved group ID" name="groupId" />
        <Field label="Program ID (optional)" name="programId" required={false} />
        <label>
          WhatsApp category
          <select className={selectStyle} name="category">
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <Field label="Monthly cap in KES" type="number" name="monthly" />
        <Field label="Monthly recipient limit" name="recipients" type="number" />
        <Field label="Last day" name="ends" type="date" />
        <p>Allows the chairperson and secretary to spend from this wallet within the approved limits.</p>
        <Button type="submit" disabled={command.isPending}>
          Approve sponsorship
        </Button>
      </form>
      {d.sponsors.map((s) => (
        <div key={s.id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <span>
            {s.beneficiary} · {s.category} · {kes(s.remaining)} left · until {when(s.ends_at)}
          </span>
          <Button
            variant="outline"
            disabled={command.isPending}
            onClick={() => command.mutate({ action: 'revoke', body: { id: s.id } })}
          >
            Revoke
          </Button>
        </div>
      ))}
    </Panel>
  );
}
function Composer({ d, command, scope }: Section & { scope: string }) {
  const [id, setId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [params, setParams] = useState<CampaignParameter[]>([]);
  function updateParameter(index: number, value: CampaignParameter) {
    const next = params.slice();
    next[index] = value;
    setParams(next);
  }
  const [payer, setPayer] = useState('');
  const [time, setTime] = useState('');
  const t = d.templates.find((t) => t.id === id);
  const estimate = useMutation({
    mutationFn: () =>
      api.post<Quote>('/communications/quote', {
        templateId: id,
        memberIds: selected,
        parameters: params,
        sponsorId: payer || undefined,
        scheduledAt: time ? new Date(time + ':00+03:00').toISOString() : undefined,
      }),
    retry: false,
  });
  const q = estimate.data;
  const reset = () => {
    estimate.reset();
    command.reset();
  };
  return (
    <Panel title="WhatsApp campaign">
      {!d.flags.dispatch && (
        <p className="rounded-lg bg-muted p-3">Live delivery is disabled. No funds will be reserved.</p>
      )}
      {d.draft && (
        <Button
          variant="outline"
          disabled={command.isPending || estimate.isPending}
          onClick={() => {
            if (!d.draft) return;
            reset();
            setId(d.draft.template_id);
            setSelected(d.draft.member_ids);
            setParams(d.draft.parameters);
            setTime('');
            setPayer('');
          }}
        >
          Restore draft · review payer again
        </Button>
      )}
      {!d.templates.length ? (
        <p>No approved templates are available for this group.</p>
      ) : (
        <form
          className="space-y-4"
          onChange={reset}
          onSubmit={(e) => {
            e.preventDefault();
            estimate.mutate();
          }}
        >
          <fieldset disabled={estimate.isPending || command.isPending} className="grid min-w-0 gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-3">
              <label className="block">
                Approved template
                <select
                  className={selectStyle}
                  required
                  value={id}
                  onChange={(e) => {
                    setId(e.target.value);
                    setParams([]);
                    setPayer('');
                  }}
                >
                  <option value="">Select a template</option>
                  {d.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {t.language} · {t.category} · v{t.version}
                    </option>
                  ))}
                </select>
              </label>
              {t?.variables.map((v, i) => {
                const value = params[i] ?? '';
                return (
                  <div key={i} className="space-y-2">
                    <label className="block">
                      {v}
                      <select
                        className={selectStyle}
                        value={typeof value === 'string' ? '' : value.field}
                        onChange={(e) => {
                          const field = nameFields.find((f) => f === e.target.value);
                          updateParameter(i, field ? { field } : '');
                        }}
                      >
                        <option value="">Same text for everyone</option>
                        {nameFields.map((field) => (
                          <option key={field} value={field}>
                            Member · {fieldLabels[field]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {typeof value === 'string' && (
                      <Input
                        aria-label={v + ' text'}
                        required
                        maxLength={200}
                        value={value}
                        onChange={(e) => updateParameter(i, e.target.value)}
                      />
                    )}
                  </div>
                );
              })}
              {t && (
                <div className="whitespace-pre-wrap break-words rounded-lg bg-muted p-4">
                  {previewTemplate(t.body, params)}
                </div>
              )}
              {params.some((value) => typeof value === 'object') && (
                <p className="text-sm text-muted-foreground">
                  Each recipient’s name comes from their member profile at delivery. Check the bracketed fields in the
                  preview before reviewing cost.
                </p>
              )}
              <label className="block">
                Pay from
                <select className={selectStyle} value={payer} onChange={(e) => setPayer(e.target.value)}>
                  <option value="">Group wallet</option>
                  {d.sponsors
                    .filter((s) => s.category === t?.category)
                    .map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.sponsor} · {kes(s.remaining)} remaining
                      </option>
                    ))}
                </select>
              </label>
              {d.flags.schedule && (
                <label className="block">
                  Optional delivery within 24 hours (EAT)
                  <Input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
                </label>
              )}
            </div>
            <RecipientPicker
              scope={scope}
              selected={selected}
              onSelect={(ids) => {
                reset();
                setSelected(ids);
              }}
            />
          </fieldset>
          <Button
            type="submit"
            disabled={!d.flags.pricing || !selected.length || estimate.isPending || command.isPending}
          >
            {estimate.isPending ? 'Checking eligibility…' : 'Review cost'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!t || !selected.length || command.isPending || estimate.isPending}
            onClick={() =>
              command.mutate({ action: 'draft', body: { templateId: id, memberIds: selected, parameters: params } })
            }
          >
            Save draft for 24 hours
          </Button>
          {estimate.error && <p role="alert">{estimate.error.message}</p>}
          {q && (
            <div className="space-y-3 rounded-lg border p-4" aria-live="polite">
              <strong>
                {q.template} · {q.category} · {q.payer}
              </strong>
              <p>
                {q.quantity} of {q.selected} eligible. Excluded for missing consent {q.reasons.noConsent}, invalid
                number {q.reasons.invalid}, unavailable membership {q.reasons.unavailable}, duplicates{' '}
                {q.reasons.duplicate}.
              </p>
              <p>
                {q.quantity} × {kes(q.unit)} · Maximum {kes(q.total)} including {kes(q.tax)} tax.{' '}
                {q.projected !== null && 'Projected balance ' + kes(q.projected)}
              </p>
              <p>
                Price version {q.version} · Expires {when(q.expires_at)} EAT
              </p>
              {q.overBudget ? (
                <p>Spending limit exceeded.</p>
              ) : q.shortfall !== '0' ? (
                <p>
                  Short by {kes(q.shortfall)}.{' '}
                  {d.flags.topups
                    ? 'Top up the selected wallet, then review cost again.'
                    : 'Payment prompts are paused.'}
                </p>
              ) : (
                !q.funded && <p>Wallet unavailable.</p>
              )}
              <Button
                type="button"
                disabled={!q.funded || !d.flags.dispatch || command.isPending}
                onClick={() =>
                  command.mutate(
                    { action: 'confirm', body: { quoteId: q.id } },
                    {
                      onSuccess: () => {
                        estimate.reset();
                        setSelected([]);
                      },
                    },
                  )
                }
              >
                Reserve {kes(q.total)} and {time ? 'schedule' : 'queue'}
              </Button>{' '}
              <Button type="button" variant="outline" onClick={() => estimate.reset()}>
                Cancel quote
              </Button>
            </div>
          )}
          <Feedback command={command} />
        </form>
      )}
    </Panel>
  );
}
