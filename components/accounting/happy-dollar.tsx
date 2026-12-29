'use client';
import { GivingReport } from './giving-report';
import { useState } from 'react';
import { rotaryYear } from '@/lib/groups/rotary';
import type { Gift, DuesBook } from '@/lib/utils/dues';
import { formatKES } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const select = 'block h-10 w-full rounded-md border bg-background px-2';
const happy = 'Happy Dollar';
const sum = (list: Gift[]) => list.reduce((n, x) => n + Number(x.amount), 0);
export function Giving({
  book,
  gifts,
  save,
}: {
  book: DuesBook;
  gifts: Gift[];
  save: (
    x: { action: 'give'; method: string; [key: string]: unknown } | { action: 'withdraw'; id: string },
  ) => Promise<unknown>;
}) {
  const [person, setPerson] = useState('');
  const [method, setMethod] = useState('cash');
  const [category, setCategory] = useState(happy);
  const [pledge, setPledge] = useState('');
  const [request, setRequest] = useState(() => crypto.randomUUID());
  const [month, setMonth] = useState('');
  const guests = new Map(gifts.filter((g) => g.guest_id).map((g) => [g.guest_id!, g.guest_name!]));
  const names = new Map(book.members.map((m) => [m.id, m.name]));
  const name = (g: Gift) => g.guest_name ?? names.get(g.membership_id!) ?? 'Former member';
  const history = gifts.filter(
    (g) => (!person || (g.membership_id ?? g.guest_id) === person) && (!category || g.category === category),
  );
  const received = history.filter((g) => g.state === 'received');
  const selected = history.find((g) => g.id === pledge && g.state === 'pledged');
  const paid = (id: string) => sum(received.filter((g) => g.pledge_id === id));
  const guest = person === 'new' || guests.has(person);
  const years = [...new Set(received.map((x) => rotaryYear(x.date)))];
  const monthly = received.filter((x) => x.date.startsWith(month));
  const categories = [
    ...new Set([happy, 'Fellowship', 'Project fundraising', 'Other', ...gifts.map((g) => g.category)]),
  ];
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Happy Dollar & voluntary giving</h2>
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-semibold">Happy Dollar & pledge reports</summary>
        <GivingReport group={book.group} gifts={gifts} names={names} />
      </details>
      <p>
        Record a gift directly or track an optional pledge. Only received gifts count as club income. Pledges never
        create invoices or arrears.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          Contributor
          <select
            className={select}
            value={person}
            onChange={(e) => {
              setPerson(e.target.value);
              setPledge('');
              setMonth('');
            }}
          >
            <option value="">Everyone · view history</option>
            <option value="new">New non-member</option>
            <optgroup label="Members">
              {book.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Non-members">
              {[...guests].map(([id, n]) => (
                <option key={id} value={id}>
                  {n} · {id.slice(0, 6)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          Giving category
          <select
            className={select}
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPledge('');
              setMonth('');
            }}
          >
            <option value="">All categories · view history</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      {person && category && (guest || book.members.some((m) => m.id === person && m.active)) && (
        <form
          key={person + category + pledge + method + request}
          className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const amount = Number(f.get('amount'));
            const who = person === 'new' ? String(f.get('name')).trim() : (names.get(person) ?? guests.get(person));
            if (
              !confirm(
                (method === 'cash'
                  ? 'Confirm cash already received'
                  : method === 'pledge'
                    ? 'Record optional pledge'
                    : 'Send one M-Pesa prompt with contributor consent') +
                  ' · ' +
                  who +
                  ' · ' +
                  category +
                  ' · ' +
                  formatKES(amount) +
                  (f.get('phone') ? ' · ' + f.get('phone') : '') +
                  '?',
              )
            )
              return;
            try {
              await save({
                action: 'give',
                method,
                amount,
                category,
                note: String(f.get('note')),
                requestId: request,
                pledgeId: selected?.id,
                ...(person === 'new' ? { guestName: who } : guest ? { guestId: person } : { membershipId: person }),
                phone: f.get('phone') || undefined,
              });
              setRequest(crypto.randomUUID());
              setPledge('');
              if (person === 'new') setPerson(request);
            } catch {
              /* The parent displays errors and refreshes the register. */
            }
          }}
        >
          {person === 'new' && (
            <label>
              Non-member name
              <Input required name="name" maxLength={100} />
            </label>
          )}
          <label>
            Action
            <select value={method} className={select} onChange={(e) => setMethod(e.target.value)}>
              <option value="cash">Record cash received</option>
              <option value="mpesa">Request M-Pesa payment</option>
              {!selected && <option value="pledge">Record optional pledge</option>}
            </select>
          </label>
          {guest && method === 'mpesa' && (
            <label>
              Consenting guest’s mobile number
              <Input type="tel" name="phone" required placeholder="07… or 01…" />
            </label>
          )}
          <label>
            Amount (KES)
            <Input
              type="number"
              min={1}
              max={selected ? Number(selected.amount) - paid(selected.id) : 999999999}
              step={1}
              required
              name="amount"
            />
          </label>
          <label>
            Reason, project or event (optional)
            <Input name="note" maxLength={160} defaultValue={selected?.note} />
          </label>
          {selected && (
            <p>
              Applying to {selected.date} pledge · {formatKES(Number(selected.amount) - paid(selected.id))} remaining{' '}
              <Button type="button" variant="outline" onClick={() => setPledge('')}>
                Unlink
              </Button>
            </p>
          )}
          <Button className="self-end" type="submit">
            {method === 'cash' ? 'Record cash received' : method === 'mpesa' ? 'Send M-Pesa request' : 'Save pledge'}
          </Button>
        </form>
      )}
      <h3 className="font-semibold">Contribution history · {category || 'All categories'}</h3>
      <p>
        Received all time {formatKES(sum(received))} · {received.length} {received.length === 1 ? 'gift' : 'gifts'}
      </p>
      {years.map((y) => (
        <p key={y}>
          Rotary year {y}–{y + 1} · {formatKES(sum(received.filter((x) => rotaryYear(x.date) === y)))}
        </p>
      ))}
      <label className="block max-w-xs">
        Filter history by month
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </label>
      {month && (
        <p>
          Received this month {formatKES(sum(monthly))} · {monthly.length} gifts
        </p>
      )}
      {history
        .filter((x) => x.date.startsWith(month))
        .map((g) => {
          const remaining = Number(g.amount) - paid(g.id);
          return (
            <div className="space-y-1 border-t pt-3" key={g.id}>
              <strong>
                {name(g)} · {formatKES(g.amount)}
              </strong>
              <p>
                {g.date} · {g.category} · {g.method === 'mpesa' ? 'M-Pesa' : g.method} ·{' '}
                {g.state === 'pledged' && !remaining ? 'fulfilled' : g.state} {g.receipt} {g.note}
              </p>
              {g.method === 'pledge' && (
                <p>
                  Received {formatKES(paid(g.id))}
                  {g.state === 'pledged' && remaining > 0 && (
                    <>
                      {' '}
                      · Remaining {formatKES(remaining)}{' '}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setPerson(g.membership_id ?? g.guest_id!);
                          setCategory(g.category);
                          setMethod('cash');
                          setPledge(g.id);
                        }}
                      >
                        Apply gift
                      </Button>{' '}
                      <Button
                        variant="outline"
                        type="button"
                        onClick={() => {
                          if (confirm('Withdraw the remaining pledge? Received gifts stay recorded.'))
                            void save({ action: 'withdraw', id: g.id })
                              .then(() => setPledge(''))
                              .catch(() => {});
                        }}
                      >
                        Withdraw pledge
                      </Button>
                    </>
                  )}
                </p>
              )}
            </div>
          );
        })}
    </section>
  );
}
