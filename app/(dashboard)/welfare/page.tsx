'use client';
import { Language } from './language';
import { translator } from '@/lib/welfare/language';

import { useEntitlements } from '@/hooks/use-entitlements';
import { Claim, VerifyCard } from './self-service';
import { receiptText } from '@/lib/welfare/statement';
import { Report } from './report';
import { Operations, Payout } from './operations';
import { isWelfareOnly } from '@/lib/groups/workspace';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Setup } from './setup';
import { api } from '@/lib/api/client';
import type { Scheme, SchemeAction } from '@/lib/welfare/schemes';
import { Family, Dues, useFamily } from './governance';
import { useState } from 'react';
import { WelfareUpdates } from './updates';
import { label } from '@/lib/welfare/updates';
import { Plus, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/shared/status-pill';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { PaginatedTable } from '@/components/shared/paginated-table';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import {
  useWelfareRequests,
  useWelfareHistory,
  useCreateWelfareRequest,
  useReviewWelfareRequest,
  useWelfarePool,
  type WelfareRequestRow,
} from '@/hooks/use-welfare';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod/v3';
import { useToast } from '@/hooks/use-toast';
import { formatKES, formatDate, getErrorMessage } from '@/lib/utils';
import { useHasPermission } from '@/lib/auth/use-permission';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { LastMileDialog } from './last-mile-dialog';

const requestSchema = z.object({
  requestType: z.enum([
    'funeral',
    'hospital',
    'emergency',
    'education',
    'maternity',
    'bereavement',
    'disability',
    'other',
  ]),
  title: z.string().min(5),
  description: z.string().optional(),
  amountRequested: z.coerce.number().positive(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
});

type WelfareRequestForm = z.infer<typeof requestSchema>;
// hookform/resolvers v5 requires useForm's generics to distinguish the raw
// input shape (fields with a Zod .default() are optional here) from the
// resolved output shape (defaults applied) -- see the other useForm<...>
// call sites in this file for the same pattern.
type WelfareRequestFormInput = z.input<typeof requestSchema>;

const priorityClass: Record<string, string> = {
  urgent: 'text-red-600 font-semibold',
  high: 'text-orange-500 font-medium',
  normal: 'text-foreground',
  low: 'text-muted-foreground',
};

export default function WelfarePage() {
  const { user } = useAuth();
  return isTenantUser(user) ? <WelfareWorkspace key={user.groupId + user.id} /> : null;
}
function WelfareWorkspace() {
  const [page, setPage] = useState(1);
  const [focused, setFocused] = useState('');
  const [sw, setSw] = useState(() => {
    try {
      return localStorage.getItem('welfare-language') === 'sw';
    } catch {
      return false;
    }
  });
  const tr = translator(sw);
  const [mine, setMine] = useState(false);
  const [statusFilter, setStatus] = useState('all');
  const [openRequest, setOpenRequest] = useState(false);
  const [lastMileGroup, setLastMileGroup] = useState<string | null>(null);
  const [reviewRow, setReviewRow] = useState<WelfareRequestRow | null>(null);
  const [approveAmount, setApproveAmount] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const { toast } = useToast();
  const canManage = useHasPermission('welfare.manage');
  const canNominate = useHasPermission('welfare.request');
  const { user } = useAuth();
  const tenantUser = canNominate && isTenantUser(user) ? user : null;

  const groupId = isTenantUser(user) ? user.groupId : '';
  const family = useFamily(groupId, tenantUser?.id ?? '');
  const [beneficiary, setBeneficiary] = useState('');
  const [schemeId, setSchemeId] = useState('general');
  const [appeal, setAppeal] = useState(false);
  const [newScheme, setNewScheme] = useState(false);
  const cache = useQueryClient();
  const schemeQuery = useQuery({
    queryKey: ['welfare', 'schemes', groupId, user?.id],
    queryFn: () => api.get<Scheme[]>('/welfare/schemes'),
    enabled: !!groupId,
  });
  const schemes = schemeQuery.data ?? [];
  const selected = schemes.find((s) => s.id === schemeId);
  const eligible =
    schemeId === 'general' ||
    (!!selected && !selected.waiting && Number(selected.member_paid) >= Number(selected.minimum_paid));
  const manage = useMutation({
    mutationFn: (data: SchemeAction) => api.post<{ id: string }>('/welfare/schemes', data),
    onSuccess: async (result, action) => {
      await cache.invalidateQueries({ queryKey: ['welfare'] });
      setNewScheme(false);
      setHistoryPage(0);
      setPage(1);
      setStatus('all');
      setFocused('');
      setSchemeId(result.id);
      toast({
        title:
          action.action === 'reminders'
            ? tr('Reminders updated')
            : action.action === 'create'
              ? tr('Scheme created')
              : tr('Contribution assigned'),
      });
    },
    onError: (error) =>
      toast({ variant: 'destructive', title: tr('Could not save changes'), description: getErrorMessage(error) }),
  });
  const [allHistory, setAllHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(0);
  const history = useWelfareHistory(
    isTenantUser(user) ? user.groupId : '',
    isTenantUser(user) ? user.id : '',
    historyPage,
    allHistory ? undefined : schemeId,
    canManage,
  );
  const contributions = history.data?.contributions;
  const { data, isLoading, isError, error } = useWelfareRequests(
    {
      page,
      schemeId,
      limit: 20,
      ...(focused && canManage ? { requestId: focused } : {}),
      ...(mine && canManage ? { memberId: user?.id } : {}),
      ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
    },
    { scope: groupId + user?.id + canManage },
  );
  const { data: poolData, isError: poolError, refetch: reloadPool } = useWelfarePool({ schemeId, groupId });
  const entitlements = useEntitlements();
  const standalone = isWelfareOnly(entitlements.workspaceModules);
  // pageSize is not a param the members API accepts (silently dropped by
  // zod's non-strict parse, leaving `limit` at its default of 20) — matches
  // the working contributions/page.tsx precedent (docs/audits/
  // optimization-2026-09).

  const createReq = useCreateWelfareRequest();
  const reviewReq = useReviewWelfareRequest(reviewRow?.id ?? '');

  const reqForm = useForm<WelfareRequestFormInput, unknown, WelfareRequestForm>({
    resolver: zodResolver(requestSchema),
    defaultValues: { requestType: 'emergency', priority: 'normal' },
  });
  const onSubmitRequest = async (values: WelfareRequestForm) => {
    try {
      await createReq.mutateAsync({
        ...values,
        beneficiaryId: beneficiary || undefined,
        schemeId: schemeId === 'general' ? undefined : schemeId,
      });
      toast({ title: sw ? 'Ombi limetumwa' : 'Welfare request submitted' });
      setOpenRequest(false);
      setBeneficiary('');
      reqForm.reset();
    } catch (e) {
      toast({ variant: 'destructive', title: tr('Error'), description: getErrorMessage(e) });
    }
  };

  const openReview = (row: WelfareRequestRow) => {
    setReviewRow(row);
    // Default to approving the full request; the officer edits this down for a
    // partial award. Never 0 — see onApprove.
    setApproveAmount(String(Number(row.proposed_amount ?? row.amount_requested)));
    setRejectReason('');
  };
  const closeReview = () => {
    setReviewRow(null);
    setApproveAmount('');
    setRejectReason('');
  };

  /**
   * UX_UI_OPTIMIZATION_AUDIT_2026-08.md M3. This previously called
   * `onApprove(reviewId, 0)` — and 0 does not fail silently or record a zero
   * award: ReviewWelfareRequestSchema declares `amountApproved` as
   * `.positive().optional()`, so 0 is rejected by the validator and the
   * request 400s. The Quick Review approve button could never approve
   * anything. The officer now confirms an explicit amount, pre-filled with
   * the full request (which is also what welfare.service.ts falls back to
   * when the field is omitted: `data.amountApproved ?? req.amount_requested`).
   */
  const onApprove = async () => {
    if (!reviewRow) return;
    const amount = Number(approveAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast({
        variant: 'destructive',
        title: tr('Enter an approved amount'),
        description: tr('Must be greater than zero.'),
      });
      return;
    }
    setReviewBusy(true);
    try {
      const result = await reviewReq.mutateAsync({
        action: 'approve',
        confirmProposal: !!reviewRow.proposed_amount,
        amountApproved: amount,
      });
      toast({
        title:
          result.status === 'under_review'
            ? tr('Recommendation saved. Another officer must confirm.')
            : tr('Request approved'),
      });
      closeReview();
    } catch (e) {
      toast({ variant: 'destructive', title: tr('Error'), description: getErrorMessage(e) });
    } finally {
      setReviewBusy(false);
    }
  };

  /** Reject used to hard-code 'Declined by officer' as the reason, so the
   *  audit trail recorded nothing about why. Matches the enterprise
   *  disbursements flow: a typed reason is required. */
  const onReject = async () => {
    if (!reviewRow || rejectReason.trim().length < 5) return;
    setReviewBusy(true);
    try {
      await reviewReq.mutateAsync({
        action: 'reject',
        confirmProposal: !!reviewRow.proposed_amount,
        rejectionReason: rejectReason.trim(),
      });
      toast({ title: tr('Request rejected') });
      closeReview();
    } catch (e) {
      toast({ variant: 'destructive', title: tr('Error'), description: getErrorMessage(e) });
    } finally {
      setReviewBusy(false);
    }
  };

  const summary = poolData?.summary;

  const columns = [
    {
      key: 'title',
      header: tr('Request'),
      render: (row: WelfareRequestRow) => (
        <div>
          <p className="font-medium text-sm">{row.title}</p>
          <Claim row={row} owner={canNominate && row.member_id === user?.id} scope={groupId + user?.id + canManage} />
          <p className="text-xs text-muted-foreground capitalize">{label(row.request_type, sw)}</p>
        </div>
      ),
    },
    {
      key: 'member',
      header: tr('Member'),
      render: (row: WelfareRequestRow) => <span className="text-sm">{row.member_name}</span>,
    },
    {
      key: 'amount',
      header: tr('Requested'),
      render: (row: WelfareRequestRow) => (
        <div className="text-right">
          <p className="font-semibold text-sm">{formatKES(row.amount_requested)}</p>
          {row.amount_approved && (
            <p className="text-xs text-green-600">
              {tr('Approved:')} {formatKES(row.amount_approved)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'priority',
      header: tr('Priority'),
      render: (row: WelfareRequestRow) => (
        <span className={`text-xs capitalize ${priorityClass[row.priority] ?? ''}`}>{label(row.priority, sw)}</span>
      ),
    },
    {
      key: 'status',
      header: tr('Status'),
      render: (row: WelfareRequestRow) => (
        <>
          <StatusPill status={row.status} label={sw ? tr(row.status.replaceAll('_', ' ')) : undefined} />
          {row.status === 'under_review' && row.proposed_amount && (
            <p className="text-xs">
              {tr('1 of 2 ·')} {formatKES(row.proposed_amount)}
            </p>
          )}
        </>
      ),
    },
    {
      key: 'created_at',
      header: tr('Date'),
      render: (row: WelfareRequestRow) => <span className="text-xs">{formatDate(row.created_at)}</span>,
    },
    {
      key: 'actions',
      header: '',
      render: (row: WelfareRequestRow) =>
        row.status === 'approved' ? (
          <Payout row={row} />
        ) : canManage &&
          isTenantUser(user) &&
          !row.voted &&
          row.member_id !== user.id &&
          ['pending', 'under_review'].includes(row.status) ? (
          <Button size="sm" variant="outline" onClick={() => openReview(row)}>
            {tr('Review')}
          </Button>
        ) : null,
    },
  ];

  return (
    <Language.Provider value={sw}>
      <div lang={sw ? 'sw' : 'en'} className="space-y-6">
        {canManage && <VerifyCard group={groupId} user={user?.id ?? ''} />}
        <PageHeader
          title={standalone ? 'Welfare Yetu' : tr('Welfare')}
          description={
            sw
              ? 'Mfuko wa ustawi wa wanachama. Michango huandikwa kiotomatiki baada ya uthibitisho wa M-Pesa.'
              : 'Community welfare fund and member support. Contributions are recorded automatically from provider-confirmed M-Pesa payments.'
          }
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setAllHistory(false);
                  setHistoryPage(1);
                }}
              >
                {sw ? 'Historia ya michango' : 'Contribution history'}
              </Button>
              {tenantUser && <Family group={groupId} member={tenantUser.id} />}
              {tenantUser && (
                <Button
                  id="last-mile-beneficiaries"
                  variant="outline"
                  onClick={() => setLastMileGroup(tenantUser.groupId)}
                >
                  {tr('Last Mile beneficiaries')}
                </Button>
              )}
              {canNominate && (
                <Button
                  disabled={!eligible}
                  onClick={() => {
                    setBeneficiary('');
                    setOpenRequest(true);
                  }}
                >
                  <Plus size={16} className="mr-2" /> {sw ? 'Tuma ombi' : 'Submit Request'}
                </Button>
              )}
            </>
          }
        />

        {isTenantUser(user) && (
          <WelfareUpdates
            group={groupId}
            user={user.id}
            manage={canManage}
            standalone={standalone}
            included={entitlements.has('kitabu_yetu')}
            sw={sw}
            language={(v) => {
              setSw(v);
              try {
                localStorage.setItem('welfare-language', v ? 'sw' : 'en');
              } catch {
                /* Session only */
              }
            }}
            focus={(scheme, id) => {
              setSchemeId(scheme);
              setMine(false);
              setPage(1);
              setStatus('all');
              setFocused(id);
              document.getElementById('claim-list')?.scrollIntoView();
            }}
          />
        )}
        {canManage && isTenantUser(user) && (
          <Setup
            group={groupId}
            user={user.id}
            create={() => {
              setAppeal(false);
              setNewScheme(true);
            }}
            history={() => {
              setAllHistory(true);
              setHistoryPage(1);
            }}
          />
        )}
        {tenantUser && lastMileGroup === tenantUser.groupId && (
          <LastMileDialog
            groupId={tenantUser.groupId}
            memberId={tenantUser.id}
            onClose={() => setLastMileGroup(null)}
          />
        )}

        <section className="space-y-3 rounded-xl border p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
              {sw ? 'Mpango wa ustawi' : 'Welfare scheme'}
              <select
                className="h-10 min-w-0 max-w-full rounded-md border bg-background px-3"
                value={schemeId}
                onChange={(e) => {
                  setFocused('');
                  setSchemeId(e.target.value);
                  setPage(1);
                  setStatus('all');
                }}
              >
                <option value="general">{sw ? 'Ustawi wa jumla' : 'General welfare'}</option>
                {schemes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {canManage && (
              <Button
                variant="outline"
                onClick={() => {
                  setAppeal(false);
                  setNewScheme(true);
                }}
              >
                {tr('New scheme')}
              </Button>
            )}
          </div>
          {schemeQuery.isError && (
            <Button variant="outline" onClick={() => void schemeQuery.refetch()}>
              {tr('Retry loading schemes')}
            </Button>
          )}
          {selected ? (
            <p className="text-sm">
              {tr('Your contributions')} {formatKES(selected.member_paid)} {tr('· Minimum')}{' '}
              {formatKES(selected.minimum_paid)} {tr('· Maximum per request')} {formatKES(selected.benefit_limit)}.{' '}
              {selected.waiting
                ? tr('Waiting period ends ') + selected.eligible_from
                : eligible
                  ? tr('Contribution requirement met.')
                  : tr('You need more contributions before requesting support.')}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tr(
                'Confirmed payments arrive in General welfare. Officers can assign whole receipts to other schemes from contribution history.',
              )}
            </p>
          )}
          {selected && (
            <p className="text-sm">
              {selected.approvals_required === 2
                ? tr('Two officers must agree on the award. A rejection closes the request.')
                : tr('One officer reviews each request.')}{' '}
              {tr('Monthly dues')} {formatKES(selected.monthly_due)}
            </p>
          )}
          {canManage && (selected || schemeId === 'general') && (
            <Report
              key={schemeId}
              group={groupId}
              user={user?.id ?? ''}
              scheme={schemeId}
              name={selected?.name ?? tr('General welfare')}
            />
          )}
          {selected && Number(selected.monthly_due) > 0 && (
            <Dues
              name={selected.name}
              key={selected.id}
              scheme={selected.id}
              group={groupId}
              member={user?.id ?? ''}
              manage={canManage}
            />
          )}
          {(selected || schemeId === 'general') && (
            <Operations
              key={schemeId}
              scheme={selected}
              collected={summary?.totalCollected}
              manage={canManage}
              save={(data) => manage.mutate(data)}
            />
          )}
        </section>
        <Dialog open={newScheme} onOpenChange={setNewScheme}>
          <DialogContent className="max-h-[85dvh] overflow-auto">
            <DialogHeader>
              <DialogTitle>{tr('New welfare scheme')}</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                manage.mutate({
                  action: 'create',
                  name: String(fields.get('name')),
                  minimumPaid: Number(fields.get('minimum')),
                  benefitLimit: Number(fields.get('maximum')),
                  constitution: String(fields.get('constitution')),
                  waitingDays: Number(fields.get('waiting')),
                  appeal: appeal
                    ? { target: Number(fields.get('target')), deadline: String(fields.get('deadline')) }
                    : undefined,
                  monthlyDue: Number(fields.get('monthly')),
                  approvalsRequired: fields.get('approvals') === '2' ? 2 : 1,
                });
              }}
            >
              <label className="block">
                {tr('Scheme name')}
                <Input name="name" required minLength={2} maxLength={80} />
              </label>
              <label className="block">
                {tr('Minimum total contributions per member (KES)')}
                <Input type="number" name="minimum" min="0" step="0.01" required defaultValue="0" />
              </label>
              <label className="block">
                {tr('Maximum per request (KES)')}
                <Input type="number" name="maximum" min="0.01" step="0.01" required />
              </label>
              <label className="block">
                <input type="checkbox" checked={appeal} onChange={(e) => setAppeal(e.target.checked)} />{' '}
                {tr('Emergency appeal for group members')}
              </label>
              {appeal && (
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    {tr('Target (KES)')}
                    <Input type="number" name="target" required min="1" />
                  </label>
                  <label>
                    {tr('Last collection date')}
                    <Input type="date" name="deadline" required />
                  </label>
                </div>
              )}
              <label className="block">
                {tr('Constitution and benefit terms')}
                <textarea
                  name="constitution"
                  maxLength={4000}
                  className="block w-full rounded border bg-background p-2"
                  placeholder={
                    sw
                      ? 'Eleza matukio yanayostahiki na nyaraka zinazohitajika. Viongozi hukagua masharti haya.'
                      : 'Describe covered events and documentation. Officers review these terms manually.'
                  }
                />
              </label>
              <label className="block">
                {tr('Waiting days after joining the group')}
                <Input name="waiting" type="number" min="0" max="3650" required defaultValue="0" />
              </label>
              <label className="block">
                {tr('Monthly dues per active member (KES)')}
                <Input name="monthly" disabled={appeal} type="number" min="0" step="0.01" defaultValue="0" required />
              </label>
              <p className="text-xs">
                {tr(
                  'Due at month end starting this month or the joining month, whichever is later. Enter 0 to disable.',
                )}
              </p>
              <label className="block">
                {tr('Approval process')}
                <select name="approvals" className="block w-full rounded border bg-background p-2">
                  <option value="1">{tr('One officer')}</option>
                  <option value="2">{tr('Two officers · recommendation and confirmation')}</option>
                </select>
              </label>
              <p className="text-sm text-muted-foreground">{tr('These rules are fixed once the scheme is created.')}</p>
              <Button disabled={manage.isPending}>{tr('Create scheme')}</Button>
            </form>
          </DialogContent>
        </Dialog>
        {poolError ? (
          <div role="alert">
            {tr('Fund totals unavailable.')}{' '}
            <Button variant="outline" onClick={() => void reloadPool()}>
              {tr('Retry')}
            </Button>
          </div>
        ) : !summary ? (
          <p role="status">{tr('Loading fund totals…')}</p>
        ) : (
          <>
            <Card className="bg-muted/40">
              <CardContent className="pt-5">
                <p className="text-sm font-medium">{tr('Available for new approvals')}</p>
                <p className="text-3xl font-semibold tabular-nums">{formatKES(summary.available)}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatKES(summary.reserved)} {tr('reserved for approved requests awaiting payment')}
                </p>
              </CardContent>
            </Card>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="pt-5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {tr('Fund Balance')}
                  </p>
                  <p className="text-2xl font-bold mt-1 text-green-600">{formatKES(summary?.balance ?? 0)}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {tr('Collected:')} {formatKES(summary?.totalCollected ?? 0)}
                  </p>
                </CardContent>
              </Card>
              <StatCard title="Total Disbursed" value={formatKES(summary?.totalDisbursed ?? 0)} />
              <Card>
                <CardContent className="pt-5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {tr('Pending Requests')}
                  </p>
                  <p className="text-2xl font-bold mt-1 text-yellow-600">{summary?.pendingCount ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-5">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    {tr('Approved (Pending Disbursement)')}
                  </p>
                  <p className="text-2xl font-bold mt-1 text-blue-600">{summary?.approvedCount ?? 0}</p>
                </CardContent>
              </Card>
            </div>
          </>
        )}
        {canManage && canNominate && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={mine}
              onChange={(e) => {
                setFocused('');
                setMine(e.target.checked);
                setPage(1);
              }}
            />
            {sw ? 'Onyesha maombi yangu pekee' : 'Show only my claims'}
          </label>
        )}
        <div id="claim-list" className="scroll-mt-24">
          {focused && (
            <Button variant="outline" onClick={() => setFocused('')}>
              {sw ? 'Onyesha maombi yote' : 'Show all claims'}
            </Button>
          )}
        </div>
        <Tabs
          value={statusFilter}
          onValueChange={(v) => {
            setFocused('');
            setStatus(v);
            setPage(1);
          }}
        >
          <TabsList className="h-auto max-w-full flex-wrap justify-start">
            {['all', 'pending', 'under_review', 'approved', 'disbursed', 'rejected'].map((s) => (
              <TabsTrigger key={s} value={s} className="min-h-10 capitalize">
                {label(s, sw)}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={statusFilter} className="mt-4">
            <PaginatedTable
              data={data}
              isLoading={isLoading}
              isError={isError}
              error={error}
              stackOnMobile
              columns={columns}
              onPageChange={setPage}
              emptyMessage={sw ? 'Hakuna maombi yaliyopatikana' : 'No welfare requests found'}
            />
          </TabsContent>
        </Tabs>

        <Dialog open={historyPage > 0} onOpenChange={(open) => !open && setHistoryPage(0)}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {tr('Contribution history ·')}{' '}
                {allHistory ? tr('All schemes') : (selected?.name ?? tr('General welfare'))}
              </DialogTitle>
            </DialogHeader>
            {history.isError ? (
              <Button onClick={() => void history.refetch()}>{tr('Retry loading contributions')}</Button>
            ) : !contributions ? (
              <p role="status">{tr('Loading payments…')}</p>
            ) : !contributions.total ? (
              <p>{tr('No confirmed contributions yet.')}</p>
            ) : (
              <>
                <ul className="divide-y">
                  {contributions.items.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3 py-3">
                      <div>
                        {item.member_name}
                        <p className="text-xs text-muted-foreground">
                          {formatDate(item.created_at)} · {item.mpesa_receipt_number ?? tr('No reference')}
                        </p>
                      </div>
                      <div className="text-right">
                        <strong>{formatKES(item.amount)}</strong>
                        {item.confirmed && isTenantUser(user) && (
                          <Button
                            className="block"
                            variant="link"
                            size="sm"
                            onClick={() => {
                              const url = URL.createObjectURL(
                                new Blob([receiptText(user.groupName, item)], { type: 'text/plain;charset=utf-8' }),
                              );
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = 'receipt-' + item.id + '.txt';
                              a.click();
                              setTimeout(() => URL.revokeObjectURL(url), 5000);
                            }}
                          >
                            {tr('Receipt')}
                          </Button>
                        )}
                        {canManage && !allHistory && schemeId === 'general' && item.confirmed && schemes.length > 0 && (
                          <select
                            aria-label={sw ? 'Hamisha risiti iliyothibitishwa' : 'Assign confirmed receipt'}
                            className="block max-w-36 rounded border bg-background p-1 text-sm"
                            value=""
                            disabled={manage.isPending}
                            onChange={(e) => {
                              const target = schemes.find((s) => s.id === e.target.value);
                              if (
                                target &&
                                window.confirm(
                                  tr('Assign ') +
                                    formatKES(item.amount) +
                                    tr(' for ') +
                                    item.member_name +
                                    tr(' to ') +
                                    target.name +
                                    tr('? This cannot be undone.'),
                                )
                              )
                                manage.mutate({ action: 'allocate', schemeId: target.id, receiptId: item.id });
                            }}
                          >
                            <option value="">{tr('Assign to…')}</option>
                            {schemes.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between">
                  <Button variant="outline" disabled={historyPage <= 1} onClick={() => setHistoryPage(historyPage - 1)}>
                    {tr('Previous')}
                  </Button>
                  {historyPage} / {contributions.totalPages}
                  <Button
                    variant="outline"
                    disabled={historyPage >= contributions.totalPages}
                    onClick={() => setHistoryPage(historyPage + 1)}
                  >
                    {tr('Next')}
                  </Button>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
        {/* Submit request dialog */}
        <Dialog open={openRequest} onOpenChange={setOpenRequest}>
          <DialogContent className="max-w-md max-h-[85dvh] overflow-auto">
            <DialogHeader>
              <DialogTitle>{sw ? 'Tuma ombi la msaada' : 'Submit Welfare Request'}</DialogTitle>
            </DialogHeader>
            <form onSubmit={reqForm.handleSubmit(onSubmitRequest)} className="space-y-4">
              <label className="block">
                {sw ? 'Nani anahitaji msaada?' : 'Who needs support?'}
                <select
                  className="block w-full rounded border bg-background p-2"
                  value={beneficiary}
                  onChange={(e) => setBeneficiary(e.target.value)}
                >
                  <option value="">{sw ? 'Mimi' : 'Myself'}</option>
                  {family.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.full_name} · {b.relationship}
                    </option>
                  ))}
                </select>
              </label>
              <div className="space-y-1">
                <Label>{sw ? 'Aina ya ombi' : 'Request Type'}</Label>
                <select
                  {...reqForm.register('requestType')}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {[
                    'funeral',
                    'hospital',
                    'emergency',
                    'education',
                    'maternity',
                    'bereavement',
                    'disability',
                    'other',
                  ].map((t) => (
                    <option key={t} value={t} className="capitalize">
                      {label(t, sw)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>{sw ? 'Kichwa cha ombi' : 'Title / Subject'}</Label>
                <Input
                  {...reqForm.register('title')}
                  placeholder={sw ? 'Mfano, msaada wa bili ya hospitali' : 'e.g. Hospital bill support'}
                />
                {reqForm.formState.errors.title && (
                  <p className="text-xs text-destructive">{reqForm.formState.errors.title.message as string}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>{sw ? 'Maelezo' : 'Description'}</Label>
                <textarea
                  {...reqForm.register('description')}
                  rows={3}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder={sw ? 'Eleza hitaji la msaada…' : 'Provide details about the welfare need…'}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>{sw ? 'Kiasi kinachoombwa (KES)' : 'Amount Requested (KES)'}</Label>
                  <Input type="number" step="0.01" {...reqForm.register('amountRequested')} />
                </div>
                <div className="space-y-1">
                  <Label>{sw ? 'Kipaumbele' : 'Priority'}</Label>
                  <select
                    {...reqForm.register('priority')}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    {['low', 'normal', 'high', 'urgent'].map((p) => (
                      <option key={p} value={p} className="capitalize">
                        {label(p, sw)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpenRequest(false)}>
                  {sw ? 'Ghairi' : 'Cancel'}
                </Button>
                <Button type="submit" loading={reqForm.formState.isSubmitting}>
                  {sw ? 'Tuma ombi' : 'Submit Request'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Quick review dialog — UX_UI_OPTIMIZATION_AUDIT_2026-08.md M3.
          Was two bare buttons that fired immediately: approve sent a hardcoded
          0 (which the API rejects outright) and reject sent a hardcoded
          reason. Both decisions now require an explicit, typed input. */}
        {reviewRow && (
          <Dialog
            open={!!reviewRow}
            onOpenChange={(o) => {
              if (!o && !reviewBusy) closeReview();
            }}
          >
            <DialogContent className="max-w-md max-h-[85dvh] overflow-auto">
              <DialogHeader>
                <DialogTitle>{tr('Review welfare request')}</DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                  <p className="font-medium">{reviewRow.title}</p>
                  {reviewRow.beneficiary_name && (
                    <p>
                      {tr('Beneficiary ·')} {reviewRow.beneficiary_name}
                    </p>
                  )}
                  {reviewRow.approvals_required === 2 && (
                    <p>
                      {reviewRow.proposed_amount
                        ? tr('Final review. Confirm the proposed award or reject the request.')
                        : tr('Recommend an award for another officer to confirm. Rejecting closes this request.')}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground capitalize">
                    {label(reviewRow.request_type, sw)} · {reviewRow.member_name}
                  </p>
                  <dl className="mt-2 flex items-center justify-between gap-4">
                    <dt className="text-muted-foreground">{tr('Requested')}</dt>
                    <dd className="font-mono font-semibold">{formatKES(reviewRow.amount_requested)}</dd>
                  </dl>
                </div>

                {!canManage && (
                  <p className="text-xs text-destructive">
                    {tr('Requires treasurer or chairperson to approve or reject.')}
                  </p>
                )}

                <div className="space-y-1">
                  <Label htmlFor="approveAmount">{tr('Amount to approve (KES)')}</Label>
                  <Input
                    id="approveAmount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={approveAmount}
                    disabled={!canManage || reviewBusy || !!reviewRow.proposed_amount}
                    onChange={(e) => setApproveAmount(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {reviewRow.proposed_amount
                      ? tr('The proposed award is fixed.')
                      : tr('Lower the requested amount for a partial award.')}
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="rejectReason">{tr('Rejection reason')}</Label>
                  <Input
                    id="rejectReason"
                    value={rejectReason}
                    disabled={!canManage || reviewBusy}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder={tr('Why is this request being declined?')}
                  />
                  <p className="text-xs text-muted-foreground">{tr('Required to reject — recorded on the request.')}</p>
                </div>
              </div>

              <DialogFooter className="gap-2 sm:gap-2">
                <Button variant="outline" onClick={closeReview} disabled={reviewBusy}>
                  {sw ? 'Ghairi' : 'Cancel'}
                </Button>
                <Button
                  variant="destructive"
                  onClick={onReject}
                  loading={reviewBusy}
                  disabled={!canManage || rejectReason.trim().length < 5}
                  title={!canManage ? tr('Requires treasurer or chairperson') : undefined}
                >
                  {tr('Reject')}
                </Button>
                <Button
                  onClick={onApprove}
                  loading={reviewBusy}
                  disabled={!canManage || !(Number(approveAmount) > 0)}
                  title={!canManage ? tr('Requires treasurer or chairperson') : undefined}
                >
                  <CheckCircle2 size={16} className="mr-2" />{' '}
                  {reviewRow.approvals_required === 2
                    ? reviewRow.proposed_amount
                      ? tr('Confirm award')
                      : tr('Recommend')
                    : tr('Approve')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </Language.Provider>
  );
}
