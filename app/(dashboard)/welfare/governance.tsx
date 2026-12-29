'use client';
import { useWords } from './language';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api/client';
import { formatKES, getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { arrearsCSV, saveCSV } from '@/lib/welfare/report';
import { schedule, type Account, type Beneficiary } from '@/lib/welfare/governance';

export function useFamily(group: string, member: string) {
  return useQuery({
    queryKey: ['welfare', 'family', group, member],
    queryFn: () => api.get<Beneficiary[]>('/welfare/beneficiaries'),
    enabled: !!member,
    gcTime: 0,
  });
}
export function Family({ group, member }: { group: string; member: string }) {
  const tr = useWords();
  const [open, setOpen] = useState(false);
  const cache = useQueryClient();
  const family = useFamily(group, member);
  const change = useMutation({
    mutationFn: (data: Record<string, string>) => api.post('/welfare/beneficiaries', data),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['welfare', 'family', group, member] }),
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {tr('My beneficiaries')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-auto">
          <DialogTitle>{tr('Support beneficiaries')}</DialogTitle>
          <p className="text-sm">
            {tr(
              'Select a beneficiary when requesting assistance. Only your selected beneficiary is shared with reviewers. Last Mile nominations stay separate.',
            )}
          </p>
          {family.isError ? (
            <Button onClick={() => void family.refetch()}>{tr('Retry loading beneficiaries')}</Button>
          ) : (
            family.data?.map((b) => (
              <div className="flex items-center justify-between gap-3 border-b pb-2" key={b.id}>
                <span className="break-all">
                  {b.full_name} · {b.relationship}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() => {
                    if (window.confirm(tr('Archive this beneficiary? Past requests will keep their record.')))
                      change.mutate({ action: 'archive', id: b.id });
                  }}
                >
                  {tr('Archive')}
                </Button>
              </div>
            ))
          )}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fields = new FormData(form);
              change.mutate(
                {
                  action: 'add',
                  fullName: String(fields.get('fullName')),
                  relationship: String(fields.get('relationship')),
                },
                { onSuccess: () => form.reset() },
              );
            }}
          >
            <label className="block">
              {tr('Full name')}
              <Input name="fullName" required minLength={2} maxLength={120} />
            </label>
            <label className="block">
              {tr('Relationship')}
              <Input name="relationship" required minLength={2} maxLength={60} />
            </label>
            {change.isError && <p role="alert">{getErrorMessage(change.error)}</p>}
            <Button disabled={change.isPending}>{tr('Add beneficiary')}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Dues({
  name,
  scheme,
  group,
  member,
  manage,
}: {
  name: string;
  scheme: string;
  group: string;
  member: string;
  manage: boolean;
}) {
  const tr = useWords();
  const [search, setSearch] = useState('');
  const [overdue, setOverdue] = useState(true);
  const [report, setReport] = useState(false);
  const all = manage && report;
  const accounts = useQuery({
    queryKey: ['welfare', 'dues', group, member, scheme, all],
    queryFn: () => api.get<Account[]>(`/welfare/dues?schemeId=${scheme}&all=${all}`),
    gcTime: 0,
  });
  const rows = accounts.data ?? [];
  const owing = rows.filter((a) => schedule(a).arrears > 0);
  const visible = all
    ? (overdue ? owing : rows)
        .filter((a) => a.member_name.toLowerCase().includes(search.trim().toLowerCase()))
        .sort((a, b) => schedule(b).arrears - schedule(a).arrears)
    : rows;
  return (
    <div className="space-y-2 border-t pt-3 text-sm">
      <div className="flex flex-wrap items-center justify-between">
        <strong>{all ? tr('Member contribution report') : tr('My monthly contributions')}</strong>
        {manage && (
          <Button variant="outline" size="sm" onClick={() => setReport(!report)}>
            {all ? tr('My contributions') : tr('Member report')}
          </Button>
        )}
      </div>
      {all && accounts.data && !accounts.isError && (
        <div className="space-y-2">
          <p className="font-semibold">
            {owing.length} {tr('of')} {rows.length} {tr('members overdue ·')}{' '}
            {formatKES(owing.reduce((sum, a) => sum + Math.round(schedule(a).arrears * 100), 0) / 100)} {tr('in total')}
          </p>
          <Input
            type="search"
            aria-label={tr('Find member')}
            placeholder={tr('Find member')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <label>
              <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} />{' '}
              {tr('Overdue only')}
            </label>
            <Button
              variant="outline"
              disabled={!visible.length}
              onClick={() => saveCSV(arrearsCSV(visible, name), 'welfare-dues-' + scheme + '.csv')}
            >
              {tr('Download filtered CSV (')}
              {visible.length})
            </Button>
          </div>
          {!visible.length && <p>{tr('No matching members.')}</p>}
        </div>
      )}
      <p>{tr('Payments cover the oldest month first. Arrears include only completed months.')}</p>
      {accounts.isError ? (
        <Button onClick={() => void accounts.refetch()}>{tr('Retry loading dues')}</Button>
      ) : accounts.isLoading ? (
        <p>{tr('Loading contributions…')}</p>
      ) : (
        <div className="max-h-72 overflow-auto">
          <table className="w-full whitespace-nowrap text-left">
            <thead>
              <tr>
                {[
                  tr('Member'),
                  tr('Since'),
                  tr('Paid'),
                  tr('Overdue'),
                  tr('Due this month incl. arrears'),
                  tr('Advance'),
                  tr('Next deadline'),
                ].map((h) => (
                  <th key={h} className="pr-5 py-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((a, i) => {
                const d = schedule(a);
                return (
                  <tr key={i} className="border-t">
                    {[
                      a.member_name,
                      a.start_month,
                      formatKES(a.paid),
                      formatKES(d.arrears),
                      formatKES(d.outstanding),
                      formatKES(d.credit),
                      d.deadline,
                    ].map((value, j) => (
                      <td className="py-2 pr-5" key={j}>
                        {value}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
