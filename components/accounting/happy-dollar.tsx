'use client';
import { useRef } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatKES } from '@/lib/utils';
import type { DuesBook, DuesPlan } from '@/lib/utils/dues';
import type { DuesAction } from '@/lib/validators/dues.schema';

export function GuestPledges({
  rotary,
  plan,
  save,
}: {
  rotary: NonNullable<DuesBook['rotary']>;
  plan: DuesPlan;
  save: (a: DuesAction) => void;
}) {
  const request = useRef<string | null>(null);
  const guests = rotary.guests.filter((g) => g.plan_id === plan.id);
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">Happy Dollar · Non-members ({guests.length})</summary>
      <p className="my-3">
        Use the member invoice above for members. Record guests here without creating accounts. Only matched donations
        count as received.
      </p>
      {plan.active && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const name = String(f.get('name')).trim();
            const amount = String(f.get('amount'));
            if (confirm('Record a Happy Dollar pledge of ' + formatKES(amount) + ' for ' + name + '?'))
              save({
                action: 'guest',
                planId: plan.id,
                requestId: (request.current ??= crypto.randomUUID()),
                name,
                amount,
              });
          }}
        >
          <label>
            Guest name
            <Input name="name" maxLength={100} required />
          </label>
          <label>
            Amount (KES)
            <Input name="amount" type="number" min="0.01" step="0.01" required defaultValue={plan.amount} />
          </label>
          <Button type="submit">Record guest pledge</Button>
        </form>
      )}
      <p className="my-3">
        Use a dedicated{' '}
        <Link href="/campaigns" className="underline">
          Happy Dollar campaign
        </Link>
        . Confirm the guest and purpose before matching a full M-Pesa donation. Matching never moves funds.
      </p>
      {rotary.campaigns
        .filter((c) => c.status === 'active')
        .map((c) => (
          <Link key={c.id} className="block underline" href={'/fundraise/' + c.slug}>
            {c.title} · Give via M-Pesa
          </Link>
        ))}
      {guests.map((g) => (
        <div key={g.id} className="mt-3 space-y-2 border-t pt-3">
          <p>
            <strong>{g.guest_name}</strong> · {formatKES(g.amount)} ·{' '}
            {g.receipt ? 'Matched · ' + g.receipt : g.donation_id ? 'Donation inactive' : 'Outstanding'}
          </p>
          {!g.donation_id && rotary.campaigns.length > 0 && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const receipt = String(f.get('receipt')).trim().toUpperCase();
                if (confirm('Match ' + receipt + ' to ' + g.guest_name + ' for ' + formatKES(g.amount) + '?'))
                  save({ action: 'guestMatch', pledgeId: g.id, receipt, campaignId: String(f.get('campaign')) });
              }}
            >
              <label className="min-w-0">
                Campaign
                <select required className="block h-10 w-full rounded-md border bg-background" name="campaign">
                  <option value="">Choose campaign</option>
                  {rotary.campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                M-Pesa receipt
                <Input name="receipt" required pattern="[a-zA-Z0-9]{8,20}" />
              </label>
              <Button type="submit">Match donation</Button>
            </form>
          )}
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              const reason = prompt(
                g.donation_id
                  ? 'Why remove this match? The donation will not be refunded.'
                  : 'Why void this guest pledge?',
              );
              if (reason) save({ action: 'guestUndo', pledgeId: g.id, donationId: g.donation_id, reason });
            }}
          >
            {g.donation_id ? 'Undo match' : 'Void pledge'}
          </Button>
        </div>
      ))}
    </details>
  );
}
