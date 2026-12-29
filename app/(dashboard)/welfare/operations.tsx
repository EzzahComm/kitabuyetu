'use client';
import { useWords, useSwahili } from './language';
import { Policy } from './self-service';
import { Payments } from './payments';
import { useState } from 'react';
import type { CollectionMode } from '@/lib/welfare/setup';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { useToast } from '@/hooks/use-toast';
import { formatKES, getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogTitle, DialogContent } from '@/components/ui/dialog';
import type { Scheme, SchemeAction } from '@/lib/welfare/schemes';
import type { WelfareRequestRow } from '@/hooks/use-welfare';
import { statementCSV, type Statement } from '@/lib/welfare/statement';

function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function Payout({ row }: { row: WelfareRequestRow }) {
  const tr = useWords();
  const sw = useSwahili();
  const { user } = useAuth();
  const allowed = useHasPermission('member_payouts.manage');
  const cache = useQueryClient();
  const { toast } = useToast();
  const request = useMutation({
    mutationFn: (data: { action: string; reason?: string }) => api.post('/welfare/payout', { ...data, id: row.id }),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['welfare'] }),
    onError: (error) =>
      toast({ variant: 'destructive', title: tr('Payout unavailable'), description: getErrorMessage(error) }),
  });
  if (!allowed || !isTenantUser(user) || row.member_id === user.id) return null;
  const ask = (action: string) => {
    if (action === 'reject') {
      const reason = window.prompt(tr('Reason for declining this payout (at least five characters)'));
      if (reason?.trim()) request.mutate({ action, reason });
      return;
    }
    if (
      window.confirm(
        sw
          ? `${action === 'approve' ? 'Idhinisha' : 'Wasilisha'} malipo ya ${formatKES(row.amount_approved)} kwa ${row.member_name} kupitia nambari yake ya M-Pesa iliyosajiliwa? Idhini ya mfumo bado inahitajika.`
          : `${action === 'approve' ? 'Approve' : 'Submit'} ${formatKES(row.amount_approved)} to ${row.member_name} via their registered M-Pesa number? Platform approval is still required.`,
      )
    )
      request.mutate({ action });
  };
  if (!row.payout_status && ['chairperson', 'secretary'].includes(user.groupRole))
    return (
      <Button size="sm" disabled={request.isPending} onClick={() => ask('submit')}>
        {tr('Submit payout')}
      </Button>
    );
  if (row.payout_status === 'pending_approval' && user.groupRole === 'treasurer')
    return (
      <div className="flex gap-2">
        <Button size="sm" disabled={request.isPending} onClick={() => ask('approve')}>
          {tr('Approve payout')}
        </Button>
        <Button size="sm" variant="outline" disabled={request.isPending} onClick={() => ask('reject')}>
          {tr('Decline')}
        </Button>
      </div>
    );
  return <span className="capitalize">{tr(row.payout_status?.replaceAll('_', ' ') ?? '')}</span>;
}

export function Operations({
  scheme,
  collected,
  manage,
  save,
}: {
  scheme?: Scheme;
  collected?: number;
  manage: boolean;
  save: (data: SchemeAction) => void;
}) {
  const tr = useWords();
  const { user } = useAuth();
  const cache = useQueryClient();
  const { toast } = useToast();
  const [card, setCard] = useState(false);
  const qr = useQuery({
    queryKey: ['welfare', 'card', isTenantUser(user) ? user.groupId : null, user?.id],
    enabled: card,
    gcTime: 0,
    queryFn: async () => {
      const { token } = await api.post<{ token: string }>('/welfare/card', {});
      const canvas = document.createElement('canvas');
      const QR = await import('qrcode');
      await QR.toCanvas(canvas, location.origin + '/welfare#card=' + token, { width: 264, margin: 4 });
      return canvas;
    },
  });
  const [channel, setChannel] = useState(scheme?.reminder_channel ?? 'off');
  const [showPayments, setShowPayments] = useState(false);
  const canPay = useHasPermission('welfare.request');
  const access = useQuery({
    queryKey: ['welfare', 'collection-mode', isTenantUser(user) ? user.groupId : null, user?.id],
    enabled: canPay,
    queryFn: () => api.get<{ mode: CollectionMode }>('/welfare/collect'),
    refetchInterval: 60000,
  });
  const statement = useMutation({
    mutationFn: () => api.get<Statement>('/welfare/statement?schemeId=' + (scheme?.id ?? 'general')),
    onSuccess: (data) =>
      download(new Blob([statementCSV(data)], { type: 'text/csv;charset=utf-8' }), 'welfare-contributions.csv'),
  });
  const pay = useMutation({
    mutationFn: (amount: number) =>
      api.post<{ checkoutRequestId: string }>(
        '/welfare/collect',
        { schemeId: scheme?.id, amount },
        { headers: { 'Idempotency-Key': crypto.randomUUID() } },
      ),
    onSuccess: () => {
      setShowPayments(true);
      void cache.invalidateQueries({ queryKey: ['welfare', 'payments'] });
      toast({
        title: tr('Check your registered phone'),
        description: tr('Complete the prompt and check your payment status below.'),
      });
    },
  });
  if (!isTenantUser(user)) return null;
  const name = user.firstName + ' ' + user.lastName;
  const code = user.membershipNo ?? user.memberCode;
  const target = Number(scheme?.appeal_target);
  const saveCard = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#10384a';
    ctx.fillRect(0, 0, 900, 480);
    ctx.fillStyle = '#8cedcb';
    ctx.font = 'bold 32px sans-serif';
    ctx.fillText('WELFARE YETU', 54, 78);
    ctx.fillStyle = 'white';
    ctx.font = '36px sans-serif';
    ctx.fillText(user.groupName, 54, 157, 510);
    ctx.font = 'bold 54px sans-serif';
    ctx.fillText(name, 54, 272, 510);
    ctx.font = '35px monospace';
    ctx.fillText(code ?? '', 54, 350, 510);
    ctx.font = '22px sans-serif';
    ctx.fillText('Membership card  ·  ' + new Date().toLocaleDateString('en-KE'), 54, 430);
    if (!qr.data) return;
    ctx.drawImage(qr.data, 600, 108);
    canvas.toBlob((blob) => {
      if (blob) download(blob, 'welfare-card.png');
    });
  };
  return (
    <div className="space-y-3">
      {target > 0 && scheme && (
        <div className="rounded-lg bg-muted p-4">
          <strong>
            {tr('Emergency appeal ·')} {scheme.closed ? tr('Closed') : tr('Open until ') + scheme.appeal_deadline}
          </strong>
          <p>
            {formatKES(collected)} {tr('raised toward')} {formatKES(target)}
          </p>
          <progress aria-label={tr('Appeal progress')} className="w-full" value={collected} max={target} />
          <p className="text-xs">{tr('Group members only. The target is a goal. Contributions can exceed it.')}</p>
        </div>
      )}
      {scheme && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {tr('Scheme constitution and waiting period')}
          </summary>
          <p className="whitespace-pre-wrap break-words text-sm">
            {scheme.constitution || tr('No additional terms recorded.')}
          </p>
          <Policy key={scheme.policy_version} scheme={scheme} manage={manage} scope={user.groupId + user.id} />
          <p className="text-sm">
            {tr('Waiting period ·')} {scheme.waiting_days} {tr('days after joining the group.')}{' '}
            {scheme.waiting ? tr('Eligible from ') + scheme.eligible_from : ''}
          </p>
        </details>
      )}
      {canPay && access.isError && (
        <Button variant="outline" onClick={() => void access.refetch()}>
          {tr('Retry payment availability')}
        </Button>
      )}
      {canPay && access.data?.mode === 'off' && <p>{tr('M-Pesa collections are paused for this group.')}</p>}
      {canPay && access.data?.mode === 'sandbox' && <p>{tr('Sandbox testing only. Use a test account.')}</p>}
      {canPay && access.data?.mode === 'production' && !scheme?.closed && (
        <p className="font-medium">{tr('Live M-Pesa payment. Check the amount before entering your PIN.')}</p>
      )}
      {canPay && !access.isError && access.data && access.data.mode !== 'off' && !scheme?.closed && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const amount = Number(new FormData(e.currentTarget).get('amount'));
            if (
              window.confirm(
                tr('Request an M-Pesa prompt for ') +
                  formatKES(amount) +
                  tr(' toward ') +
                  (scheme?.name ?? tr('General welfare')) +
                  '?',
              )
            )
              pay.mutate(amount);
          }}
        >
          <label className="text-sm">
            {tr('Contribution (KES)')}
            <Input type="number" name="amount" required min="1" max="250000" step="1" />
          </label>
          <Button disabled={pay.isPending}>{tr('Pay by M-Pesa')}</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void cache.invalidateQueries({ queryKey: ['welfare'] })}
          >
            {tr('Refresh')}
          </Button>
        </form>
      )}
      {canPay && (
        <div>
          <Button
            type="button"
            variant="outline"
            aria-expanded={showPayments}
            onClick={() => setShowPayments(!showPayments)}
          >
            {showPayments ? tr('Hide payment status') : tr('My M-Pesa payments')}
          </Button>
          {showPayments && (
            <Payments key={pay.data?.checkoutRequestId} group={user.groupId} user={user.id} filter="mine" />
          )}
        </div>
      )}
      {pay.isError && <p role="alert">{getErrorMessage(pay.error)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setCard(true)}>
          {tr('My membership card')}
        </Button>
        <Button variant="outline" size="sm" disabled={statement.isPending} onClick={() => statement.mutate()}>
          {tr('My contributions (CSV)')}
        </Button>
      </div>
      {statement.isError && <p role="alert">{getErrorMessage(statement.error)}</p>}
      <Dialog open={card} onOpenChange={setCard}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle>{tr('My membership card')}</DialogTitle>
          <div className="rounded-xl bg-slate-900 p-6 text-white">
            <p className="text-emerald-300">Welfare Yetu</p>
            <p>{user.groupName}</p>
            <p className="mt-6 text-2xl font-bold">{name}</p>
            <p className="font-mono">{code}</p>
          </div>
          <p>{tr('Scan while signed in as a welfare manager in this group to check active membership.')}</p>
          {qr.isError ? (
            <Button onClick={() => void qr.refetch()}>{tr('Retry QR code')}</Button>
          ) : qr.data ? (
            <canvas
              className="mx-auto max-w-full"
              aria-label={tr('Membership verification QR code')}
              width={264}
              height={264}
              ref={(el) => {
                if (el && qr.data) el.getContext('2d')?.drawImage(qr.data, 0, 0);
              }}
            />
          ) : (
            <p>{tr('Preparing QR code…')}</p>
          )}
          <Button disabled={!qr.data || qr.isError} onClick={saveCard}>
            {tr('Download card (PNG)')}
          </Button>
        </DialogContent>
      </Dialog>
      {manage && scheme && Number(scheme.monthly_due) > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {tr('Monthly arrears reminders ·')} {scheme.reminder_channel}
          </summary>
          <form
            className="mt-2 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              const template = String(new FormData(e.currentTarget).get('template') ?? '');
              if (channel === 'off' || window.confirm(tr('Enable monthly reminders billed to this group?')))
                save({
                  action: 'reminders',
                  schemeId: scheme.id,
                  channel: channel as 'sms' | 'whatsapp' | 'off',
                  template: template || undefined,
                });
            }}
          >
            <p className="text-sm">
              {tr('One attempt per overdue member per month. SMS credits or prepaid WhatsApp charges apply.')}
            </p>
            <select
              aria-label={tr('Reminder channel')}
              className="rounded border bg-background p-2"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            >
              <option value="off">{tr('Off')}</option>
              <option value="sms">SMS</option>
              <option value="whatsapp">WhatsApp</option>
            </select>
            {channel === 'whatsapp' && (
              <label className="block text-sm">
                {tr('Approved utility template ID (scheme name, amount in KES)')}
                <Input name="template" required />
              </label>
            )}
            <Button size="sm" className="ml-2">
              {tr('Save reminders')}
            </Button>
          </form>
        </details>
      )}
    </div>
  );
}
