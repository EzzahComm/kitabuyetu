'use client';
import { useState } from 'react';
import Link from 'next/link';
import { rotaryYear } from '@/lib/groups/rotary';
import { formatKES } from '@/lib/utils';
import { cents, rotaryLabels, type DuesBook, type RotaryKind } from '@/lib/utils/dues';
import { Card } from '@/components/ui/card';

export function RotaryFinance({ book }: { book: DuesBook }) {
  const current = rotaryYear();
  const [year, setYear] = useState(current);
  if (!book.rotary) return null;
  const { totals, guests } = book.rotary;
  const years = Array.from(
    new Set([current, current - 1, current + 1, ...totals.map((t) => t.year), ...guests.map((g) => g.year)]),
  ).sort((a, b) => b - a);
  const kinds = new Map(book.plans.map((p) => [p.id, p.rotary_kind]));
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Rotary finances</h2>
        <label>
          Rotary year{' '}
          <select
            className="rounded-md border bg-background p-2"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}–{y + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Rotary invoices and guest pledges due from 1 July {year} to 30 June {year + 1}. Matched amounts reflect eligible
        M-Pesa receipts, including later payments.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right tabular-nums">
          <thead>
            <tr>
              <th className="text-left">Category</th>
              <th>Billed or pledged</th>
              <th>Matched</th>
              <th>Outstanding</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(rotaryLabels) as RotaryKind[]).map((kind) => {
              const rows = totals.filter((t) => t.year === year && kinds.get(t.plan_id) === kind);
              const pledges = kind === 'happy_dollar' ? guests.filter((g) => g.year === year) : [];
              const billed =
                pledges.reduce((sum, g) => sum + cents(g.amount), 0) + rows.reduce((a, t) => a + cents(t.billed), 0);
              const matched =
                pledges.reduce((sum, g) => sum + (g.receipt ? cents(g.amount) : 0), 0) +
                rows.reduce((a, t) => a + cents(t.matched), 0);
              return (
                <tr key={kind} className="border-t">
                  <th scope="row" className="py-3 text-left font-medium">
                    {rotaryLabels[kind]}
                  </th>
                  {[billed, matched, billed - matched].map((n, i) => (
                    <td className="whitespace-nowrap pl-3" key={i}>
                      {formatKES(n / 100)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <h3 className="font-semibold">M-Pesa reconciliation</h3>
      <p>
        Choose a member below to split posted receipts across invoices or reverse a match. Review unmatched provider
        transactions in{' '}
        <Link className="underline" href="/mpesa/reconciliations">
          M-Pesa reconciliations
        </Link>
        .
      </p>
    </Card>
  );
}
