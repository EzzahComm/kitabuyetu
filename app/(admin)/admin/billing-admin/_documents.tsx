'use client';

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import type { QuoteAccount } from '@/lib/billing/document-history';
import { quotationRates } from '@/lib/billing/quotation-rates';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const field = 'block w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const emptyLine = () => ({ key: crypto.randomUUID(), description: '', quantity: '1', plan: '', unitPrice: '' });

export function BillingDocuments() {
  const qc = useQueryClient();
  const [account, setAccount] = useState<QuoteAccount | null>(null);
  const [accountSearch, setAccountSearch] = useState('');
  const [client, setClient] = useState('');
  const [recipient, setRecipient] = useState('');
  const search = useDebouncedValue(accountSearch.trim());
  const accounts = useQuery({
    queryKey: ['billing-quote-accounts', search],
    queryFn: () => adminFetch<QuoteAccount[]>('/api/admin/billing/documents/accounts?q=' + encodeURIComponent(search)),
    enabled: !account && search.length >= 2,
  });
  function selectAccount(value: QuoteAccount | null) {
    setAccount(value);
    setAccountSearch('');
    setClient(value?.name ?? '');
    setRecipient(value?.email ?? '');
    setRequestId('');
  }
  const [lines, setLines] = useState([{ key: 'first', description: '', quantity: '1', plan: '', unitPrice: '' }]);
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const total = lines.reduce((sum, l) => sum + Math.round(Number(l.unitPrice) * 100) * Number(l.quantity), 0) / 100;
  const blank = lines.find((line) => !line.description && !line.plan && !line.unitPrice && line.quantity === '1');
  function addRate(name: string) {
    const rate = quotationRates.flatMap((group) => group.items).find((item) => item.description === name);
    if (!rate) return;
    const { description, plan, unitPrice } = rate;
    const line = { ...(blank ?? emptyLine()), description, plan, unitPrice };
    setLines(blank ? lines.map((row) => (row === blank ? line : row)) : [...lines, line]);
    setRequestId('');
  }
  function update(key: string, column: 'description' | 'quantity' | 'plan' | 'unitPrice', value: string) {
    setLines(lines.map((l) => (l.key === key ? { ...l, [column]: value } : l)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const id = requestId || crypto.randomUUID();
    setRequestId(id);
    setBusy(true);
    setMessage('');
    try {
      const result = await adminFetch<{ number: string }>('/api/admin/billing/documents', {
        method: 'POST',
        json: {
          kind: 'quotation',
          account: account ? { kind: account.kind, id: account.id } : undefined,
          id,
          ...values,
          items: lines.map((l) => ({
            description: l.description,
            quantity: Number(l.quantity),
            plan: l.plan,
            unitPrice: l.unitPrice,
          })),
        },
      });
      setMessage(result.number + ' queued for email with its PDF attached.');
      form.reset();
      selectAccount(null);
      void qc.invalidateQueries({ queryKey: ['billing-documents', 'admin'] });
      setLines([emptyLine()]);
      setRequestId('');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not queue the document.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Issue a quotation</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} onChange={() => setRequestId('')} className="mt-4">
          <fieldset disabled={busy} className="space-y-4 text-sm">
            <div className="space-y-2">
              {account ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Linked {account.kind}: <strong>{account.name}</strong>
                  </span>
                  <Button variant="outline" size="sm" type="button" onClick={() => selectAccount(null)}>
                    Remove link
                  </Button>
                </div>
              ) : (
                <>
                  <label className="block">
                    Link a client account (optional)
                    <input
                      className={field}
                      type="search"
                      maxLength={150}
                      placeholder="Find a group or organization"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                    />
                  </label>
                  {search.length >= 2 &&
                    (accounts.isError ? (
                      <p role="alert">
                        Account search failed.{' '}
                        <button type="button" onClick={() => accounts.refetch()}>
                          Retry
                        </button>
                      </p>
                    ) : accounts.isLoading ? (
                      <p>Searching accounts…</p>
                    ) : accounts.data?.length ? (
                      <ul className="max-h-40 overflow-y-auto rounded border">
                        {accounts.data.map((a) => (
                          <li key={a.kind + a.id}>
                            <button
                              className="w-full px-3 py-2 text-left hover:bg-accent"
                              type="button"
                              onClick={() => selectAccount(a)}
                            >
                              {a.name} · {a.kind}
                              {a.email ? ' · ' + a.email : ''}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No matching accounts.</p>
                    ))}
                  <p className="text-xs text-muted-foreground">
                    Link an account to show the quotation in its billing history. External clients receive their
                    quotation by email.
                  </p>
                </>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label>
                Client name
                <input
                  className={field}
                  name="client"
                  value={client}
                  onChange={(e) => setClient(e.target.value)}
                  required
                  maxLength={150}
                />
              </label>
              <label>
                Recipient email
                <input
                  className={field}
                  name="email"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  type="email"
                  required
                  maxLength={254}
                />
              </label>
              <label>
                Valid through
                <input className={field} name="validUntil" type="date" required />
              </label>
            </div>
            <label className="block">
              Add from rate card
              <select
                className={field}
                value=""
                disabled={!blank && lines.length >= 50}
                onChange={(e) => addRate(e.target.value)}
              >
                <option value="" disabled>
                  Choose a service or subscription
                </option>
                {quotationRates.map(({ label, items }) => (
                  <optgroup key={label} label={label}>
                    {items.map(({ description, price }) => (
                      <option key={description} value={description}>
                        {description} · {price}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <p className="text-xs text-muted-foreground">
              For monthly services, enter the number of months in Qty. Confirm starting rates and enter agreed prices
              and registrar costs before sending.
            </p>
            {lines.map((l, i) => (
              <fieldset key={l.key} className="grid gap-2 sm:grid-cols-[3fr_1fr_2fr_2fr_auto] sm:items-end">
                <legend className="sr-only">Service {i + 1}</legend>
                <label>
                  Description
                  <input
                    className={field}
                    required
                    maxLength={255}
                    value={l.description}
                    onChange={(e) => update(l.key, 'description', e.target.value)}
                  />
                </label>
                <label>
                  Qty
                  <input
                    className={field}
                    required
                    type="number"
                    min="1"
                    max="10000"
                    value={l.quantity}
                    onChange={(e) => update(l.key, 'quantity', e.target.value)}
                  />
                </label>
                <label>
                  Plan or unit (optional)
                  <input
                    className={field}
                    maxLength={40}
                    value={l.plan}
                    onChange={(e) => update(l.key, 'plan', e.target.value)}
                  />
                </label>
                <label>
                  Unit rate (KES)
                  <input
                    className={field}
                    required
                    type="number"
                    min="0"
                    max="9999999.99"
                    step=".01"
                    value={l.unitPrice}
                    onChange={(e) => update(l.key, 'unitPrice', e.target.value)}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  disabled={lines.length === 1}
                  aria-label={'Remove service ' + (i + 1)}
                  onClick={() => {
                    setRequestId('');
                    setLines(lines.filter((row) => row.key !== l.key));
                  }}
                >
                  Remove
                </Button>
              </fieldset>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={lines.length >= 50}
              onClick={() => {
                setRequestId('');
                setLines([...lines, emptyLine()]);
              }}
            >
              Add service
            </Button>
            <p>
              Total before tax{' '}
              <strong>
                KES {total.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </p>
            <label className="block">
              Terms and conditions (optional)
              <textarea className={field} name="terms" maxLength={2000} />
            </label>
            <Button type="submit">{busy ? 'Queuing…' : 'Email PDF'}</Button>
          </fieldset>
        </form>
        <p role="status" className="mt-2 text-sm">
          {message}
        </p>
      </CardContent>
    </Card>
  );
}
