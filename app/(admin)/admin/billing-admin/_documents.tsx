'use client';

import { useState, type FormEvent } from 'react';
import { adminFetch } from '@/hooks/use-admin';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const field = 'block w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const emptyLine = () => ({ key: crypto.randomUUID(), description: '', quantity: '1', plan: '', unitPrice: '' });

export function BillingDocuments() {
  const [kind, setKind] = useState('quotation');
  const [lines, setLines] = useState([{ key: 'first', description: '', quantity: '1', plan: '', unitPrice: '' }]);
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const total = lines.reduce((sum, l) => sum + Math.round(Number(l.unitPrice) * 100) * Number(l.quantity), 0) / 100;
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
        json:
          kind === 'quotation'
            ? {
                kind,
                id,
                ...values,
                items: lines.map((l) => ({
                  description: l.description,
                  quantity: Number(l.quantity),
                  plan: l.plan,
                  unitPrice: l.unitPrice,
                })),
              }
            : { kind, number: values.number },
      });
      setMessage(result.number + ' queued for email with its PDF attached.');
      form.reset();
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
        <CardTitle>Billing documents</CardTitle>
      </CardHeader>
      <CardContent>
        <label className="block max-w-xs text-sm">
          Document type
          <select
            className={field}
            disabled={busy}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setMessage('');
              setRequestId('');
            }}
          >
            <option value="quotation">New quotation</option>
            <option value="invoice">Existing group invoice</option>
            <option value="receipt">Existing group receipt</option>
          </select>
        </label>
        <form key={kind} onSubmit={submit} onChange={() => setRequestId('')} className="mt-4">
          <fieldset disabled={busy} className="space-y-4 text-sm">
            {kind === 'quotation' ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label>
                    Client name
                    <input className={field} name="client" required maxLength={150} />
                  </label>
                  <label>
                    Recipient email
                    <input className={field} name="email" type="email" required maxLength={254} />
                  </label>
                  <label>
                    Valid through
                    <input className={field} name="validUntil" type="date" required />
                  </label>
                </div>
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
                      Plan (optional)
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
              </>
            ) : (
              <label className="block max-w-sm">
                {kind === 'invoice' ? 'Invoice number' : 'Receipt number'}
                <input className={field} name="number" maxLength={50} required />
                <span className="text-muted-foreground">Uses the billing recipient on record.</span>
              </label>
            )}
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
