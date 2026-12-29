'use client';
import { rotaryYear } from '@/lib/groups/rotary';
import { GuestPledges } from './happy-dollar';
import { RotaryFinance } from './rotary-finance';
import {
  rotaryLabels,
  type RotaryKind,
  cents,
  dueDate,
  oldestFirst,
  type DuesBook,
  type DuesPlan,
  type DuesInvoice,
} from '@/lib/utils/dues';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { formatKES } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import type { DuesAction } from '@/lib/validators/dues.schema';

const path = '/accounting/dues';
const select = 'block h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const number = (id: string) => 'D-' + id.slice(0, 13).toUpperCase();
const money = { type: 'number', min: '0.01', step: '0.01', required: true };
type Action = DuesAction | { action: 'happyPrompt'; invoiceId: string; expectedAmount: string };
type Save = (data: Action) => void;

function Plan({ plan, book, save }: { plan: DuesPlan; book: DuesBook; save: Save }) {
  const [cycle, setCycle] = useState(0);
  const [target, setTarget] = useState('');
  const individual =
    plan.rotary_kind === 'happy_dollar' || plan.rotary_kind === 'fine' || plan.rotary_kind === 'project';
  const project = book.rotary?.projects.find((p) => p.id === plan.project_id);
  const raised =
    book.rotary?.totals.filter((t) => t.plan_id === plan.id).reduce((n, t) => n + cents(t.matched), 0) ?? 0;
  const date = dueDate(plan, cycle);
  const active = book.members.filter((m) => m.active);
  const recipient = target ? active.find((m) => m.id === target)?.name : active.length + ' active members';
  return (
    <Card className="space-y-3 p-4">
      <h3 className="font-semibold">
        {plan.name} · {formatKES(plan.amount)}{' '}
        <span className="text-sm text-muted-foreground">{plan.active ? plan.cadence : 'Paused'}</span>
      </h3>
      {plan.rotary_kind === 'happy_dollar' && (
        <p>Issue the pledge to one member, then select their statement below and choose Collect Happy Dollar.</p>
      )}
      {plan.rotary_kind && <p>{rotaryLabels[plan.rotary_kind]}</p>}
      {project && plan.fundraising_goal && (
        <div className="space-y-1">
          <p>
            {project.name} · {formatKES(raised / 100)} matched toward {formatKES(plan.fundraising_goal)} campaign goal
          </p>
          <progress
            aria-label={project.name + ' fundraising'}
            className="w-full"
            value={Math.min(raised, cents(plan.fundraising_goal))}
            max={cents(plan.fundraising_goal)}
          />
        </div>
      )}
      {plan.active && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-48">
            Bill to
            <select className={select} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{individual ? 'Choose a member' : 'All active members (' + active.length + ')'}</option>
              {active.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <div className="flex items-center gap-2">
              {plan.cadence !== 'once' && (
                <Button
                  variant="outline"
                  aria-label="Previous cycle"
                  disabled={!cycle}
                  onClick={() => setCycle(cycle - 1)}
                >
                  −
                </Button>
              )}
              <time>{date}</time>
              {plan.cadence !== 'once' && (
                <Button
                  variant="outline"
                  aria-label="Next cycle"
                  disabled={cycle >= 1200}
                  onClick={() => setCycle(cycle + 1)}
                >
                  +
                </Button>
              )}
            </div>
          </label>
          <Button
            disabled={!recipient || !active.length || (individual && !target) || (!!plan.rotary_kind && !book.rotary)}
            onClick={() => {
              if (
                confirm(
                  'Issue ' +
                    plan.name +
                    ' for ' +
                    recipient +
                    ' at ' +
                    formatKES(plan.amount) +
                    ' each, due ' +
                    date +
                    '? Existing invoices will be skipped.',
                )
              )
                save({
                  action: 'issue',
                  planId: plan.id,
                  cycle,
                  membershipId: target || null,
                  expectedAmount: plan.amount,
                });
            }}
          >
            Issue invoices
          </Button>
        </div>
      )}
      {plan.rotary_kind === 'happy_dollar' && book.rotary && (
        <GuestPledges key={book.rotary.guests.length} plan={plan} rotary={book.rotary} save={save} />
      )}
      <details>
        <summary className="cursor-pointer text-sm font-medium">Change future dues</summary>
        <form
          className="mt-2 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            save({ action: 'edit', planId: plan.id, amount: String(f.get('amount')), active: f.has('active') });
          }}
        >
          <label>
            {plan.rotary_kind === 'happy_dollar' ? 'Default Happy Dollar amount (KES)' : 'KES per member'}
            <Input {...money} name="amount" defaultValue={plan.amount} />
          </label>
          <label>
            <input type="checkbox" name="active" defaultChecked={plan.active} /> Active
          </label>
          <Button type="submit" variant="outline">
            Save plan
          </Button>
        </form>
      </details>
    </Card>
  );
}

function Statement({ book, member, save }: { book: DuesBook; member: string; save: Save }) {
  const [selected, setSelected] = useState('');
  const [split, setSplit] = useState<Record<string, string>>({});
  const [print, setPrint] = useState<DuesInvoice | null>(null);
  const receipt = book.receipts.find((r) => r.id === selected);
  const unpaid = book.invoices.filter((i) => !i.voided && cents(i.balance) > 0);
  const open = unpaid.filter((i) => !i.disputed && !i.happy);
  const history = book.invoices
    .filter((i) => i.happy)
    .sort((a, b) => (b.happy_date ?? b.due_date).localeCompare(a.happy_date ?? a.due_date));
  const confirmed = history.filter((i) => i.happy_status === 'paid' && i.happy_date);
  const years = [...new Set(confirmed.map((i) => rotaryYear(i.happy_date!)))];

  const lines = open.filter((i) => Number(split[i.id]) > 0).map((i) => ({ invoiceId: i.id, amount: split[i.id] }));
  const total = lines.reduce((sum, l) => sum + cents(l.amount), 0);
  const left = receipt ? cents(receipt.available) - total : 0;
  return (
    <div className="space-y-4">
      {history.length > 0 && (
        <section className="space-y-2 rounded-md border p-4">
          <h3 className="font-semibold">Happy Dollar · {member}</h3>
          <p>
            Received all time {formatKES(confirmed.reduce((n, i) => n + cents(i.amount), 0) / 100)} · {confirmed.length}{' '}
            payments
          </p>
          {years.map((y) => (
            <p key={y}>
              {y}–{y + 1} ·{' '}
              {formatKES(
                confirmed.filter((i) => rotaryYear(i.happy_date!) === y).reduce((n, i) => n + cents(i.amount), 0) / 100,
              )}
            </p>
          ))}
          <p>
            Record each pledge as a one-time Happy Dollar invoice. Collect from the invoice to credit club income
            directly.
          </p>
          {history.map((i) => (
            <div key={i.id} className="border-t pt-2">
              {i.happy_date ?? 'Due ' + i.due_date} · {i.description} · {formatKES(i.amount)} ·{' '}
              {i.voided ? 'Void' : (i.happy_status ?? 'Pledged')} {i.happy_receipt}
            </div>
          ))}
        </section>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">Invoices</h3>
        <strong>Outstanding {formatKES(unpaid.reduce((sum, i) => sum + cents(i.balance), 0) / 100)}</strong>
      </div>
      {!book.invoices.length && <p>No invoices for this member.</p>}
      {book.invoices.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div>
            <strong>
              {i.description} · {formatKES(i.amount)}
            </strong>
            <p className="text-muted-foreground">
              {number(i.id)} · Due {i.due_date}
            </p>
          </div>
          <span>
            {i.voided ? 'Void' : cents(i.balance) ? formatKES(i.balance) + (i.overdue ? ' overdue' : ' due') : 'Paid'}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setPrint(i)}>
              View
            </Button>
            {book.rotary &&
              i.happy &&
              !i.disputed &&
              !i.voided &&
              (!i.happy_status || i.happy_status === 'failed') &&
              cents(i.amount) === cents(i.balance) && (
                <Button
                  type="button"
                  onClick={() => {
                    if (
                      confirm(
                        'Send one M-Pesa request for ' +
                          formatKES(i.amount) +
                          ' to ' +
                          member +
                          ' for ' +
                          i.description +
                          '? Payment credits club income and leaves member savings unchanged.',
                      )
                    )
                      save({ action: 'happyPrompt', invoiceId: i.id, expectedAmount: i.amount });
                  }}
                >
                  Collect Happy Dollar
                </Button>
              )}
            {(!i.happy_status || i.happy_status === 'failed') &&
              !i.disputed &&
              !i.voided &&
              cents(i.amount) === cents(i.balance) && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const reason = prompt('Why void this invoice? This cycle will stay void.');
                    if (reason) save({ action: 'void', invoiceId: i.id, reason });
                  }}
                >
                  Void
                </Button>
              )}
          </div>
        </div>
      ))}
      {print &&
        createPortal(
          <div
            className="fixed inset-0 z-50 overflow-auto bg-white p-6 text-black print:static"
            id="dues-print"
            role="dialog"
            aria-label="Member invoice"
          >
            <style>{'@media print {body > :not(#dues-print){display:none!important}}'}</style>
            <article className="mx-auto max-w-xl space-y-5">
              <h1 className="text-2xl font-semibold">{book.group}</h1>
              <h2>
                Member invoice {number(print.id)} {print.voided ? '· VOID' : ''}
              </h2>
              <p>{member}</p>
              <p>
                Issued {print.issued} · Due {print.due_date}
              </p>
              <p>
                {print.description} · {formatKES(print.amount)}
              </p>
              {book.matches
                .filter((m) => m.invoice_id === print.id && m.state === 'matched')
                .map((m) => (
                  <p key={m.id}>
                    M-Pesa {m.receipt} · {formatKES(m.amount)}
                  </p>
                ))}
              {!print.voided && <strong>Balance {formatKES(print.balance)}</strong>}
              <div className="flex gap-3 print:hidden">
                <Button onClick={() => window.print()}>Print or save PDF</Button>
                <Button variant="outline" onClick={() => setPrint(null)}>
                  Close
                </Button>
              </div>
            </article>
          </div>,
          document.body,
        )}
      <h3 className="font-semibold">Match a payment</h3>
      <p className="text-muted-foreground">
        Only posted M-Pesa contributions appear here. Matching leaves the ledger unchanged.
      </p>
      <select
        aria-label="Available payment"
        className={select}
        value={receipt?.id ?? ''}
        onChange={(e) => {
          setSelected(e.target.value);
          setSplit({});
        }}
      >
        <option value="">{book.receipts.length ? 'Choose a receipt' : 'No available receipts'}</option>
        {book.receipts.map((r) => (
          <option key={r.id} value={r.id}>
            {r.date} · {r.receipt} · {formatKES(r.available)} available
          </option>
        ))}
      </select>
      {receipt && open.length > 0 && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              confirm(
                'Match ' +
                  formatKES(total / 100) +
                  ' from ' +
                  receipt.receipt +
                  ' to ' +
                  lines.length +
                  ' invoice(s) for ' +
                  member +
                  '?',
              )
            )
              save({
                action: 'allocate',
                requestId: crypto.randomUUID(),
                contributionId: receipt.id,
                expectedAvailable: receipt.available,
                lines,
              });
          }}
        >
          <Button type="button" variant="outline" onClick={() => setSplit(oldestFirst(receipt.available, open))}>
            Fill oldest first
          </Button>
          {open.map((i) => (
            <label key={i.id} className="flex flex-wrap items-center justify-between gap-2">
              {i.description} · {i.due_date} · {formatKES(i.balance)} due
              <Input
                className="w-36"
                type="number"
                placeholder="KES"
                step="0.01"
                min="0"
                max={i.balance}
                value={split[i.id] ?? ''}
                onChange={(e) => setSplit({ ...split, [i.id]: e.target.value })}
              />
            </label>
          ))}
          <p>Remaining on receipt {formatKES(left / 100)}</p>
          <Button type="submit" disabled={!lines.length || lines.length > 100 || left < 0}>
            Match {formatKES(total / 100)}
          </Button>
        </form>
      )}
      {unpaid.some((i) => i.disputed) && (
        <p role="status">
          A receipt is no longer eligible. Undo its inactive match before applying another payment to that invoice.
        </p>
      )}
      {book.matches.length > 0 && <h3 className="font-semibold">Payment history</h3>}
      {book.matches.map((m) => (
        <div key={m.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {m.receipt} · {number(m.invoice_id)} · {formatKES(m.amount)} · {m.state}
          </span>
          {m.state !== 'reversed' && (
            <Button
              variant="outline"
              onClick={() => {
                const reason = prompt('Why remove this allocation? The receipt will not be refunded.');
                if (reason) save({ action: 'reverse', matchId: m.id, reason });
              }}
            >
              Undo match
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

export function DuesPanel({ groupId }: { groupId: string }) {
  const [category, setCategory] = useState<RotaryKind | ''>('');
  const [member, setMember] = useState('');
  const client = useQueryClient();
  const { toast } = useToast();
  const key = ['dues', groupId];
  const query = useQuery({
    queryKey: [...key, member],
    refetchInterval: (q) => (q.state.data?.invoices.some((i) => i.happy_status === 'pending') ? 5000 : false),
    queryFn: () => api.get<DuesBook>(path + (member ? '?membershipId=' + member : '')),
  });
  const action = useMutation({
    mutationFn: (body: Action) => api.post<{ count: number }>(path, body),
    onSuccess: async (result, body) => {
      toast({
        title:
          body.action === 'happyPrompt'
            ? 'M-Pesa request sent. Awaiting confirmation.'
            : body.action === 'issue'
              ? result.count + ' new invoices issued'
              : 'Dues updated',
      });
      await client.invalidateQueries({ queryKey: key });
    },
    onError: async (error) => {
      toast({ variant: 'destructive', title: error.message });
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const book = query.data;
  if (query.isError) return <p role="alert">{query.error.message}</p>;
  if (!book) return <p>Loading dues…</p>;
  const kind = book.rotary ? category : '';
  const fixed =
    kind === 'subscription'
      ? 'yearly'
      : kind === 'happy_dollar' || kind === 'fine' || kind === 'project'
        ? 'once'
        : null;
  const selected = book.members.find((m) => m.id === member);
  return (
    <fieldset className="min-w-0 space-y-4 text-sm" disabled={action.isPending}>
      {book.rotary && <RotaryFinance book={book} />}
      <h2 className="text-lg font-semibold">Member dues</h2>
      <p>Choose a cycle and issue invoices when ready. Plans never charge members automatically.</p>
      <details className="rounded-lg border p-4" open={!book.plans.length}>
        <summary className="cursor-pointer font-semibold">New dues plan</summary>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            action.mutate(
              {
                action: 'create',
                rotary:
                  kind === 'project'
                    ? { kind, goal: String(f.get('goal')), projectId: String(f.get('projectId')) }
                    : kind
                      ? { kind }
                      : undefined,
                name: String(f.get('name')),
                amount: String(f.get('amount')),
                cadence: fixed ?? (f.get('cadence') as DuesPlan['cadence']),
                firstDue: String(f.get('firstDue')),
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          {book.rotary && (
            <label>
              Category
              <select className={select} value={kind} onChange={(e) => setCategory(e.target.value as RotaryKind | '')}>
                <option value="">General dues</option>
                {Object.entries(rotaryLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === 'project' && (
            <>
              <label>
                Service project
                <select required className={select} name="projectId">
                  <option value="">Choose a project</option>
                  {book.rotary?.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Campaign goal (KES)
                <Input name="goal" {...money} />
              </label>
              <p>Issue only to members who pledged. Set the pledge amount before issuing each invoice.</p>
            </>
          )}
          <label>
            {kind === 'fine' ? 'Fine reason and event' : 'Plan name'}
            <Input
              required
              name="name"
              minLength={2}
              maxLength={100}
              placeholder={kind === 'fine' ? 'Late arrival · 12 July' : kind ? rotaryLabels[kind] : 'Membership dues'}
            />
          </label>
          <label>
            {kind === 'happy_dollar' ? 'Default Happy Dollar amount (KES)' : 'KES per member'}
            <Input name="amount" {...money} />
          </label>
          <label>
            Frequency
            <select
              key={kind}
              name="cadence"
              className={select}
              disabled={!!fixed}
              defaultValue={fixed ?? (kind === 'fellowship' ? 'once' : 'monthly')}
            >
              {['monthly', 'quarterly', 'yearly', 'once'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            First due date
            <Input name="firstDue" type="date" required />
          </label>
          <Button type="submit">Create plan</Button>
        </form>
      </details>
      {book.rotary && (
        <p>
          Plans and member statements below cover all years. Use the cycle buttons to select the due date before
          issuing.
        </p>
      )}
      {book.plans.map((p) => (
        <Plan key={p.id + p.active + p.amount} plan={p} book={book} save={action.mutate} />
      ))}
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Member statement</h2>
          <span>Group outstanding {formatKES(book.members.reduce((n, m) => n + cents(m.outstanding), 0) / 100)}</span>
        </div>
        <select
          className={select}
          aria-label="Member statement"
          value={member}
          onChange={(e) => setMember(e.target.value)}
        >
          <option value="">Choose a member</option>
          {book.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.active ? '' : ' (inactive)'} · {formatKES(m.outstanding)} due
            </option>
          ))}
        </select>
        {selected && (
          <Statement key={member + query.dataUpdatedAt} member={selected.name} book={book} save={action.mutate} />
        )}
      </Card>
    </fieldset>
  );
}
