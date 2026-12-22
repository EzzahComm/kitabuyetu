'use client';

import { useState } from 'react';
import { Church, RotateCcw } from 'lucide-react';
import { WORKSPACE_TEMPLATES } from '@/lib/groups/workspace-templates';

const template = WORKSPACE_TEMPLATES['church@1'];
const tabs = ['Giving', template.members, template.modules.projects!, 'Expenses', template.modules.outreach!];
const ministries = ['Worship', 'Youth', 'Community care'];
const people = [
  ['Member 01', 'Worship'],
  ['Member 02', 'Youth'],
  ['Visitor 01', 'Community care'],
];
const ledger = [
  { label: 'Offering', detail: 'Cash', amount: 4500 },
  { label: 'Tithe', detail: 'M-Pesa', amount: 12000 },
  { label: 'Transport', detail: 'Community care', amount: -2500 },
];
const money = (value: number) => 'KES ' + value.toLocaleString('en-KE');
const panel = 'rounded-2xl border border-stone-200 bg-white p-6';
const field = 'mt-2 block w-full rounded-lg border border-stone-300 bg-white p-3';
const row = 'flex items-center justify-between gap-4 border-b border-stone-100 py-4 last:border-0';

export default function Pilot() {
  const [tab, select] = useState(0);
  const [entries, setEntries] = useState(ledger);
  const [members, setMembers] = useState(people);
  const [drafts, setDrafts] = useState(['Youth fellowship meets on Saturday at 3 pm.']);
  const giving = entries.filter((e) => e.amount > 0);
  const expenses = entries.filter((e) => e.amount < 0);
  const total = giving.reduce((s, e) => s + e.amount, 0);
  const spent = -expenses.reduce((s, e) => s + e.amount, 0);
  const finance = tab === 0 || tab === 3;
  return (
    <main className="min-h-screen bg-[#f7f6f1] text-[#173e38]">
      <div className="mx-auto max-w-6xl px-5 pb-16">
        <header className="flex items-center justify-between py-6">
          <strong className="flex items-center gap-2">
            <Church /> Kitabu Yetu
          </strong>
          <button className="flex items-center gap-2 text-sm" onClick={() => location.reload()}>
            <RotateCcw size={15} /> Reset demo
          </button>
        </header>
        <section className="rounded-3xl bg-[#103e38] p-7 text-white sm:p-10">
          <p className="text-xs font-bold uppercase tracking-[.2em] text-amber-200">Church pilot · Sample data</p>
          <h1 className="my-4 font-serif text-4xl sm:text-5xl">Bethesda Ministries</h1>
          <div className="mt-8 grid grid-cols-2 gap-5 border-t border-white/20 pt-6 sm:grid-cols-4">
            {['Giving', 'Expenses', 'Net balance', 'People'].map((name, i) => (
              <div key={name}>
                <p className="text-sm text-emerald-100">{name}</p>
                <strong className="text-lg sm:text-2xl">
                  {[money(total), money(spent), money(total - spent), members.length][i]}
                </strong>
              </div>
            ))}
          </div>
        </section>
        <p className="py-4 text-sm">
          Use fictional details only. Changes clear on refresh. Payments and messages are simulated.
        </p>
        <nav className="mb-6 flex flex-wrap gap-1 border-b border-stone-200">
          {tabs.map((t, i) => (
            <button
              key={t}
              aria-pressed={i === tab}
              onClick={() => select(i)}
              className="border-b-2 border-transparent px-3 py-3 text-sm font-semibold aria-pressed:border-emerald-700 aria-pressed:text-emerald-700"
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="grid items-start gap-5 md:grid-cols-[3fr_2fr]">
          <section className={panel} aria-live="polite">
            <h2 className="mb-3 text-xl font-semibold">
              {
                [
                  'Giving register',
                  'Congregation register',
                  'Ministry teams',
                  'Expense register',
                  'Announcement drafts',
                ][tab]
              }
            </h2>
            {finance &&
              (tab === 0 ? giving : expenses).map((e, i) => (
                <div className={row} key={i}>
                  <div>
                    {e.label}
                    <p className="text-sm text-stone-500">{e.detail}</p>
                  </div>
                  <strong>{money(Math.abs(e.amount))}</strong>
                </div>
              ))}
            {tab === 1 &&
              members.map(([name, team], i) => (
                <div className={row} key={i}>
                  {name}
                  <span>{team}</span>
                </div>
              ))}
            {tab === 2 &&
              ministries.map((team) => (
                <div className={row} key={team}>
                  <strong>{team}</strong>
                  {members
                    .filter((m) => m[1] === team)
                    .map((m) => m[0])
                    .join(', ')}
                </div>
              ))}
            {tab === 4 &&
              drafts.map((message, i) => (
                <p key={i} className={row + ' break-all'}>
                  {message}
                </p>
              ))}
          </section>
          {tab === 2 ? (
            <section className={panel}>
              <button onClick={() => select(1)}>Add someone through Congregation →</button>
            </section>
          ) : (
            <form
              key={tab}
              className={panel + ' grid gap-4 text-sm font-medium'}
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const data = new FormData(form);
                const label = String(data.get('label')).trim();
                const detail = String(data.get('detail'));
                if (!label) return;
                if (finance)
                  setEntries([
                    { label, detail, amount: Number(data.get('amount')) * (tab === 0 ? 1 : -1) },
                    ...entries,
                  ]);
                if (tab === 1) setMembers([[label, detail], ...members]);
                if (tab === 4) setDrafts([label, ...drafts]);
                form.reset();
              }}
            >
              {tab === 0 ? (
                <label>
                  Giving type
                  <select className={field} name="label">
                    <option>Tithe</option>
                    <option>Offering</option>
                  </select>
                </label>
              ) : (
                <label>
                  {tab === 1 ? 'Member or visitor alias' : tab === 3 ? 'Expense description' : 'Message'}
                  <input name="label" className={field} required pattern=".*\S.*" maxLength={tab === 4 ? 160 : 40} />
                </label>
              )}
              {tab !== 4 && (
                <label>
                  {tab === 0 ? 'Payment method' : 'Ministry'}
                  <select className={field} name="detail">
                    {(tab === 0 ? ['M-Pesa', 'Cash'] : ministries).map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              )}
              {finance && (
                <label>
                  Amount (KES)
                  <input className={field} required name="amount" type="number" min="1" max="9999999" />
                </label>
              )}
              <button className="rounded-lg bg-[#14594c] p-3 font-semibold text-white">
                {['Record gift', 'Add person', '', 'Record expense', 'Save draft'][tab]}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
