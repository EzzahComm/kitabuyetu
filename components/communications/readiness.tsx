import type { groupReadiness } from '@/lib/communications/readiness';
import { Panel } from './common';

export type GroupStatus = Awaited<ReturnType<typeof groupReadiness>>[number];

export function nextStep(g: GroupStatus) {
  if (!g.subscribed) return 'Requires an active Kitabu Yetu subscription or trial.';
  if (!g.outreach) return 'Enable Communications and outreach in the group workspace.';
  if (!g.eligible) return 'Outside the current rollout.';
  const gaps = [];
  if (!g.templates) gaps.push('A platform administrator must register an approved template for this sender.');
  else if (!g.priced) gaps.push('A verified Kenyan rate is required for at least one template.');
  if (!g.optedIn) gaps.push('No members have opted in yet. Members can opt in from their WhatsApp preferences.');
  if (gaps.length) return gaps.join(' ');
  if (!g.matched) return 'Waiting for member consent matching a priced template.';
  if (!g.deliveryEnabled) return 'Setup complete. Sending is paused.';
  if (!g.funded) return 'Check the available balance or sponsorship before sending.';
  return 'Review recipients, cost and limits before sending.';
}

export function Setup({ group: g }: { group: GroupStatus }) {
  return (
    <Panel title="WhatsApp setup">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="break-words">{g.name}</strong>
        <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
          {g.deliveryEnabled ? 'Delivery enabled' : 'Sending paused'}
        </span>
      </div>
      <p>{nextStep(g)}</p>
      <dl className="grid grid-cols-2 gap-3 border-t pt-3 md:grid-cols-4">
        {Object.entries({
          'Approved templates': g.templates,
          'With verified rates': g.priced,
          'Opted-in numbers': g.optedIn,
          'Matching numbers': g.matched,
        }).map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">
        Each matching number has opted in to a category with a priced template. Consent is checked again before
        delivery.
      </p>
    </Panel>
  );
}

export function Rollout({ groups, mode }: { groups: GroupStatus[]; mode: string }) {
  return (
    <Panel title="Group WhatsApp rollout">
      <p>
        <strong>
          {groups.filter((g) => g.eligible).length} of {groups.length} active groups eligible
        </strong>{' '}
        · {groups.filter((g) => g.canFund).length} with matching consent and rates
      </p>
      {mode === 'setup' ? (
        <p>Setup only. Members can update consent. Payment prompts and sending are paused.</p>
      ) : (
        <p>Rollout mode · {mode}</p>
      )}
      <ul className="max-h-80 divide-y overflow-auto" aria-label="Group requirements">
        {groups.map((g) => (
          <li key={g.id} className="grid gap-1 py-3 sm:grid-cols-2 sm:gap-4">
            <div className="break-words">
              <strong>{g.name}</strong>
              <div className="text-xs text-muted-foreground">
                {g.id.slice(0, 8)} · {g.templates} approved templates · {g.priced} priced templates · {g.optedIn}{' '}
                opted-in numbers · {g.matched} matching numbers
              </div>
            </div>
            <p>{nextStep(g)}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
