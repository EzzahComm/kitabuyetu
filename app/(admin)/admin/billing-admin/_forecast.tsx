'use client';
import { useState } from 'react';
import { Actuals } from './_actuals';
import type { Snapshot } from '@/lib/services/commercial-snapshot';
import { snapshotMetrics, assumptions, forecast, lines, products, tiers, type Product } from '@/lib/billing/commercial';
import { CHANGISHA_PRICING } from '@/types/enums';

const money = (n: number) => 'KES ' + n.toLocaleString('en-KE', { maximumFractionDigits: 2 });
export function Forecast() {
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const baseline = snapshot && snapshotMetrics(snapshot);
  const totals = forecast(inputs, baseline);
  function field(key: string, label: string) {
    return (
      <input
        aria-label={label}
        type="number"
        min="0"
        max={key in assumptions ? 1e10 : 1e6}
        placeholder="0"
        value={inputs[key] ?? ''}
        onChange={(e) => setInputs({ ...inputs, [key]: e.target.value })}
        className="w-full min-w-0 rounded-md border bg-background p-2 text-right tabular-nums"
      />
    );
  }
  return (
    <>
      <Actuals
        load={(s) => {
          setSnapshot(s);
          document.getElementById('commercial-model')?.setAttribute('open', '');
        }}
      />
      <details id="commercial-model" className="rounded-xl border bg-card p-5">
        <summary className="cursor-pointer font-semibold">Model monthly revenue and costs</summary>
        {baseline && snapshot ? (
          <div className="my-4 rounded-lg bg-muted p-3 text-sm">
            Frozen at {new Date(snapshot.as_of).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT. Starting
            with {money(baseline.recurring)} monthly paid plans, {money(baseline.usage)} month-to-date withdrawal fees
            and WhatsApp sales, and {money(baseline.knownCost)} messaging costs. Receipts are excluded to avoid counting
            renewals twice. Enter only additions below, including expected remaining costs and earned SMS sales.
            Existing inputs are added.
            <button type="button" className="ml-2 underline" onClick={() => setSnapshot(undefined)}>
              Remove baseline
            </button>
          </div>
        ) : (
          <p className="my-4 text-sm">
            Enter paid subscriptions at list price. Exclude trials and count custom contracts separately. This scenario
            stays on this page and never changes billing.
          </p>
        )}
        <div className="grid gap-6 xl:grid-cols-2">
          <div>
            <div className="grid grid-cols-3 items-center gap-2 text-sm sm:grid-cols-4">
              <span className="hidden sm:block">Subscriptions</span>
              {tiers.map((t) => (
                <span key={t} className="text-right font-medium capitalize">
                  {t}
                </span>
              ))}
              {(Object.keys(products) as Product[]).map((p) => (
                <div key={p} className="contents">
                  <span className="col-span-3 sm:col-span-1">{products[p]}</span>
                  {lines
                    .filter((l) => l.product === p)
                    .map((l) => (
                      <div key={l.key} className="text-right">
                        {field(l.key, products[p] + ' ' + l.tier + ' subscriptions')}
                        <small>{money(l.price)}</small>
                      </div>
                    ))}
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-4 text-sm font-medium text-primary">
              <button
                type="button"
                onClick={() => {
                  setSnapshot(undefined);
                  setInputs({ kitabu_yetu_growth: '1000' });
                }}
              >
                Load example of 1,000 Growth groups
              </button>
              <button
                type="button"
                onClick={() => {
                  setSnapshot(undefined);
                  setInputs({});
                }}
              >
                Reset
              </button>
            </div>
          </div>
          <div className="space-y-2 text-sm">
            <p className="font-medium">Monthly amounts in whole KES</p>
            {Object.entries(assumptions).map(([key, label]) => (
              <label key={key} className="grid grid-cols-[1fr_38%] items-center gap-2">
                {label}
                {field(key, label)}
              </label>
            ))}
          </div>
        </div>
        <div aria-live="polite" className="mt-5 rounded-lg bg-muted p-4">
          {totals ? (
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries({
                'Monthly recurring revenue': totals.recurring,
                'Annual recurring revenue': totals.recurring * 12,
                [`Additional withdrawal fees (${CHANGISHA_PRICING.platformFeePct}%)`]: totals.fees,
                'Usage incl. withdrawal fees': totals.usage,
                'Total monthly revenue': totals.revenue,
                'Gross profit': totals.gross,
                'Operating result': totals.operating,
                'Result excluding setup sales': totals.withoutSetup,
              }).map(([label, n]) => (
                <div key={label}>
                  <dt className="text-xs">{label}</dt>
                  <dd className="font-semibold tabular-nums">{money(n)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>Use whole numbers from zero up to 1 million subscriptions per tier or KES 10 billion per amount.</p>
          )}
        </div>
        <p className="mt-3 text-xs">
          Blank fields count as zero. Enter costs before interpreting profit. Annual recurring revenue assumes an
          unchanged subscriber mix. Withdrawal fees use the standard rate on aggregate volume. Exclude pass-through
          M-Pesa charges.
        </p>
      </details>
    </>
  );
}
