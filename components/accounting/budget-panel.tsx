'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatKES } from '@/lib/utils';
import type { Account, PaginatedResult } from '@/types/db.types';
import type { Budget, BudgetWithLines } from '@/lib/services/budget.service';
import type { CreateBudgetPayload, UpdateBudgetPayload } from '@/lib/validators/budget.schema';
const path = '/accounting/budgets';
const select = 'h-10 min-w-0 w-full rounded-md border bg-background px-2';
function BudgetForm({
  budget,
  accounts,
  save,
}: {
  budget?: BudgetWithLines;
  accounts: Account[];
  save: (data: CreateBudgetPayload) => void;
}) {
  const blank = { accountId: '', amount: '', notes: null as string | null };
  const [rows, setRows] = useState(
    budget?.lines.map((l) => ({ accountId: l.account_id, amount: l.planned_amount, notes: l.notes })) ?? [blank],
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save({
          name: String(form.get('name')),
          periodStart: String(form.get('from')),
          periodEnd: String(form.get('to')),
          lines: rows.map((r) => ({ accountId: r.accountId, plannedAmount: Number(r.amount), notes: r.notes })),
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          Name
          <Input name="name" required minLength={2} defaultValue={budget?.name} />
        </label>
        <label>
          Start
          <Input type="date" name="from" required defaultValue={budget?.period_start} />
        </label>
        <label>
          End
          <Input type="date" name="to" required defaultValue={budget?.period_end} />
        </label>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]">
          <select
            required
            className={select}
            aria-label={'Account ' + (i + 1)}
            value={r.accountId}
            onChange={(e) => setRows(rows.map((l, j) => (i === j ? { ...l, accountId: e.target.value } : l)))}
          >
            <option value="">Select account</option>
            {accounts
              .filter((a) => a.is_active || a.id === r.accountId)
              .map((a) => (
                <option value={a.id} key={a.id} disabled={rows.some((l, j) => l.accountId === a.id && j !== i)}>
                  {a.account_code} · {a.name}
                </option>
              ))}
          </select>
          <Input
            required
            aria-label={'Planned KES ' + (i + 1)}
            type="number"
            placeholder="Planned KES"
            min="0"
            step="0.01"
            value={r.amount}
            onChange={(e) => setRows(rows.map((l, j) => (i === j ? { ...l, amount: e.target.value } : l)))}
          />
          <Button
            type="button"
            variant="outline"
            disabled={rows.length === 1}
            onClick={() => setRows(rows.filter((_, j) => i !== j))}
          >
            Remove
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={rows.length >= 200} onClick={() => setRows([...rows, blank])}>
          Add account
        </Button>
        <Button type="submit">Save draft</Button>
      </div>
    </form>
  );
}

export function BudgetPanel({ groupId, manage }: { groupId: string; manage: boolean }) {
  const [page, setPage] = useState(1);
  const [id, setId] = useState('');
  const [editing, setEditing] = useState(false);
  const client = useQueryClient();
  const key = ['accounting', 'budgets', groupId];
  const list = useQuery({
    queryKey: [...key, 'list', page],
    queryFn: () => api.get<PaginatedResult<Budget>>(path + '?page=' + page),
  });
  const detail = useQuery({
    queryKey: [...key, id],
    queryFn: () => api.get<BudgetWithLines>(path + '/' + id),
    enabled: !!id,
  });
  const accounts = useQuery({
    queryKey: ['accounting', 'budget-accounts', groupId],
    queryFn: () => api.get<Account[]>('/accounting/accounts'),
    enabled: manage && editing,
  });
  const mutation = useMutation({
    mutationFn: (data: UpdateBudgetPayload) =>
      id ? api.patch<BudgetWithLines>(path + '/' + id, data) : api.post<BudgetWithLines>(path, data),
    onSuccess: async (saved) => {
      setId(saved.id);
      setEditing(false);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const selected = detail.data;
  return (
    <fieldset disabled={mutation.isPending} className="min-w-0 space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Budgets</h2>
        {manage && (
          <Button
            onClick={() => {
              setId('');
              setEditing(true);
              mutation.reset();
            }}
          >
            New budget
          </Button>
        )}
      </div>
      {list.isLoading && <p>Loading budgets…</p>}
      {list.data?.items.map((b) => (
        <button
          key={b.id}
          type="button"
          aria-pressed={b.id === id}
          className="flex w-full flex-wrap justify-between gap-2 rounded-md border p-3 text-left aria-pressed:border-primary"
          onClick={() => {
            setId(b.id);
            setEditing(false);
            mutation.reset();
          }}
        >
          <strong>{b.name}</strong>
          <span>
            {b.period_start} – {b.period_end} · {b.status}
          </span>
        </button>
      ))}
      {list.data?.total === 0 && !editing && <p>No budgets yet.</p>}
      {list.data && list.data.totalPages > 1 && (
        <div className="flex gap-2">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button disabled={page === list.data.totalPages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
      {detail.isLoading && <p>Loading actuals…</p>}
      {(list.error || detail.error || mutation.error || accounts.error) && (
        <p role="alert" className="text-destructive">
          {(list.error ?? detail.error ?? mutation.error ?? accounts.error)?.message}
        </p>
      )}
      {editing && manage && accounts.data && (
        <Card className="space-y-3 p-4">
          <BudgetForm key={id} budget={selected} accounts={accounts.data} save={mutation.mutate} />
          <Button variant="outline" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </Card>
      )}
      {selected && !editing && (
        <Card className="space-y-3 p-4">
          <h3 className="font-semibold">
            {selected.name} · {selected.status}
          </h3>
          <p>Variance is posted activity minus plan. Positive expense variance means overspending.</p>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right tabular-nums">
              <thead>
                <tr>
                  <th className="text-left">Account</th>
                  <th>Planned</th>
                  <th>Actual</th>
                  <th>Variance</th>
                </tr>
              </thead>
              <tbody>
                {selected.lines.map((l) => (
                  <tr key={l.id} className="border-t">
                    <td className="py-3 pr-4 text-left">
                      {l.account_code} · {l.account_name}
                    </td>
                    <td className="pl-4">{formatKES(l.planned_amount)}</td>
                    <td className="pl-4">{formatKES(l.actual_amount)}</td>
                    <td
                      className={
                        l.account_type === 'expense' && Number(l.variance) > 0 ? 'pl-4 text-destructive' : 'pl-4'
                      }
                    >
                      {formatKES(l.variance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {manage && (
            <div className="flex gap-2">
              {selected.status === 'draft' && (
                <>
                  <Button variant="outline" onClick={() => setEditing(true)}>
                    Edit draft
                  </Button>
                  <Button onClick={() => mutation.mutate({ status: 'active' })}>Activate</Button>
                </>
              )}
              {selected.status === 'active' && (
                <Button
                  onClick={() => {
                    if (confirm('Close this budget?')) mutation.mutate({ status: 'closed' });
                  }}
                >
                  Close budget
                </Button>
              )}
            </div>
          )}
        </Card>
      )}
    </fieldset>
  );
}
