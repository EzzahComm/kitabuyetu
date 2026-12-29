'use client';
import { DEFAULT_MIN_WITHDRAWAL_KES, VENDOR_B2C_PLATFORM_REVIEW_KES } from '@/types/enums';

import { isValidKenyanPhone } from '@/lib/utils/phone';
import { useSearchParams } from 'next/navigation';
import { useHasPermission } from '@/lib/auth/use-permission';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { settlementAttempt, treasuryAttempt, type TreasuryAttempt } from '@/lib/api/treasury-attempt';
import { Suspense, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Send, RefreshCw, Plus, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PaginatedTable, singlePage } from '@/components/shared/paginated-table';
import { ExpandableText } from '@/components/shared/expandable-text';
import { StatusPill } from '@/components/shared/status-pill';
import { PageHeader } from '@/components/shared/page-header';
import { ConfirmDialog, MoneyActionDialog } from '@/components/shared/confirm-dialog';
import { WhatsAppPaymentApprovals } from '@/components/shared/whatsapp-payment-approvals';
import { useToast } from '@/hooks/use-toast';
import { api, ApiError } from '@/lib/api/client';
import { formatKES, formatDate, formatDateTime, getErrorMessage } from '@/lib/utils';

// ─── Types ───────────────────────────────────────────────────────────────────

interface BalanceResult {
  workingAccountBalance: number;
  utilityAccountBalance: number;
  chargesAccountBalance: number;
  queriedAt: string;
}

interface MpesaTransaction {
  id: string;
  transaction_type: string;
  direction: 'inbound' | 'outbound';
  mpesa_receipt_number: string | null;
  phone_number: string | null;
  amount: string;
  status: string;
  reference: string | null;
  description: string | null;
  failure_reason: string | null;
  created_at: string;
  completed_at: string | null;
}

interface TransactionPage {
  items: MpesaTransaction[];
  total: number;
  totalPages: number;
}

interface ReconciliationRun {
  id: string;
  status: string;
  transactions_checked: number;
  mismatches_found: number;
  resolved_count: number;
  started_at: string;
  completed_at: string | null;
}

interface ReversalRecord {
  id: string;
  original_receipt_number: string;
  amount: string;
  status: string;
  remarks: string;
  requested_by_name: string;
  created_at: string;
}

interface ReconcileResult {
  reconciliationId: string;
  transactionsChecked: number;
  mismatchesFound: number;
  resolvedCount: number;
}

interface ExternalFundingItem {
  id: string;
  organization_name: string;
  program_name: string | null;
  disbursement_type: string;
  amount: string;
  status: string;
  reference: string;
  notes: string | null;
  created_at: string;
}

interface ExternalFundingPage {
  items: ExternalFundingItem[];
  total: number;
  totalReceived: string;
}

interface BankAccountRow {
  id: string;
  bank_name: string;
  shortcode: string;
  account_number: string;
  label: string | null;
  status: 'pending_approval' | 'active' | 'rejected' | 'disabled';
  created_at: string;
  activated_at: string | null;
}

interface SettlementRow {
  id: string;
  bank_account_id: string;
  bank_name?: string;
  amount: string;
  status: string;
  requested_at: string;
  completed_at: string | null;
  failure_reason: string | null;
}

interface VendorPaymentRow {
  requested_by: string | null;
  daraja_conversation_id: string | null;
  id: string;
  channel: 'b2c' | 'b2b';
  pay_to_pochi: boolean;
  payee_name: string;
  payee_phone: string | null;
  payee_shortcode: string | null;
  payee_account: string | null;
  amount: string;
  status: string;
  requested_at: string;
  completed_at: string | null;
  failure_reason: string | null;
}

const vendorPaymentMethods = [
  { value: 'b2c', label: 'Phone' },
  { value: 'pochi', label: 'Pochi la Biashara' },
  { value: 'b2b', label: 'PayBill or till' },
] as const;

function vendorPaymentChannelLabel(payment: VendorPaymentRow): string {
  return payment.pay_to_pochi ? 'Pochi la Biashara' : payment.channel.toUpperCase();
}

// ─── API helpers — api.get / api.post return T directly ──────────────────────

const fetchBalance = () => api.get<BalanceResult | null>('/mpesa/balance');
const triggerBalance = () => api.post<{ message: string }>('/mpesa/balance', {});
const fetchTransactions = (page: number) => api.get<TransactionPage>(`/mpesa/transactions?page=${page}&limit=20`);
const fetchReversals = () => api.get<ReversalRecord[]>('/mpesa/reversal');
const fetchReconciles = () => api.get<ReconciliationRun[]>('/mpesa/reconcile');
const triggerReconcile = () => api.post<ReconcileResult>('/mpesa/reconcile', {});
const fetchFunding = () => api.get<ExternalFundingPage>('/treasury/external-funding?limit=50');

// ─── Shared display helpers ──────────────────────────────────────────────────

function reconciliationDuration(run: ReconciliationRun): string {
  if (!run.completed_at) return '—';
  const durSec = Math.round((new Date(run.completed_at).getTime() - new Date(run.started_at).getTime()) / 1000);
  return `${durSec}s`;
}

const typeLabels: Record<string, string> = {
  stk_push: 'STK Push',
  c2b: 'C2B',
  b2c: 'B2C',
  b2b: 'B2B',
  reversal: 'Reversal',
  balance_query: 'Balance',
  transaction_status: 'TX Status',
};

function TypeBadge({ type, direction }: { type: string; direction: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Badge variant="outline" className="uppercase text-[10px]">
        {typeLabels[type] ?? type}
      </Badge>
      <span className={`text-xs ${direction === 'inbound' ? 'text-green-600' : 'text-amber-600'}`}>
        {direction === 'inbound' ? '↓' : '↑'}
      </span>
    </div>
  );
}

const accounts = [
  { label: 'Working Account', key: 'workingAccountBalance' },
  { label: 'Utility Account', key: 'utilityAccountBalance' },
  { label: 'Charges Account', key: 'chargesAccountBalance' },
] as const;

const sections = [
  ['transactions', 'Transactions'],
  ['vendor-payments', 'Payments'],
  ['settlements', 'Settlements'],
  ['bank-accounts', 'Bank accounts'],
  ['funding', 'Funding'],
  ['reconciliation', 'Reconciliation'],
  ['reversals', 'Reversals'],
] as const;
type TreasurySection = (typeof sections)[number][0];

function transactionStatus(r: MpesaTransaction) {
  return (
    <div>
      <StatusPill status={r.status} size="sm" />
      {r.failure_reason && (
        <ExpandableText lines={2} className="text-[10px] text-destructive mt-0.5 max-w-[180px]">
          {r.failure_reason}
        </ExpandableText>
      )}
    </div>
  );
}

const txColumns = [
  {
    key: 'type',
    header: 'Type',
    render: (r: MpesaTransaction) => (
      <div className="space-y-1">
        <TypeBadge type={r.transaction_type} direction={r.direction} />
        <div className="text-xs text-muted-foreground md:hidden">
          <div>{formatDate(r.created_at)}</div>
          {r.phone_number && <div>{r.phone_number}</div>}
          {r.mpesa_receipt_number && <div className="font-mono">{r.mpesa_receipt_number}</div>}
        </div>
      </div>
    ),
  },
  {
    key: 'amount',
    header: 'Amount',
    render: (r: MpesaTransaction) => (
      <div className="space-y-1">
        <span className="font-medium tabular-nums">{formatKES(r.amount)}</span>
        <div className="md:hidden">{transactionStatus(r)}</div>
      </div>
    ),
  },
  { key: 'phone', header: 'Phone', hideBelow: 'md' as const, render: (r: MpesaTransaction) => r.phone_number ?? '—' },
  {
    key: 'receipt',
    header: 'Receipt',
    hideBelow: 'md' as const,
    render: (r: MpesaTransaction) => <span className="font-mono text-xs">{r.mpesa_receipt_number ?? '—'}</span>,
  },
  {
    key: 'status',
    header: 'Status',
    hideBelow: 'md' as const,
    render: transactionStatus,
  },
  { key: 'date', header: 'Date', hideBelow: 'md' as const, render: (r: MpesaTransaction) => formatDate(r.created_at) },
];

// ─── Page ────────────────────────────────────────────────────────────────────

export default function TreasuryPage() {
  return (
    <Suspense fallback={<p role="status">Loading Treasury…</p>}>
      <TreasuryRoute />
    </Suspense>
  );
}

function TreasuryRoute() {
  const params = useSearchParams();
  const canSend = useHasPermission('treasury.manage');
  const send = canSend && params.get('send') === '1';
  return <Treasury key={String(send)} send={send} canSend={canSend} />;
}

function Treasury({ send, canSend }: { send: boolean; canSend: boolean }) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [paymentOpen, setPaymentOpen] = useState(send);
  const [tab, setTab] = useState<TreasurySection>(send ? 'vendor-payments' : 'transactions');
  const visibleSections = sections.filter(([id]) => canSend || id !== 'vendor-payments');
  const [reconcileMsg, setReconcileMsg] = useState<string | null>(null);

  const balanceQ = useQuery({ queryKey: ['mpesa-balance'], queryFn: fetchBalance, staleTime: 60_000 });
  const txQ = useQuery({
    queryKey: ['mpesa-transactions', page],
    queryFn: () => fetchTransactions(page),
    enabled: tab === 'transactions',
    staleTime: 30_000,
  });
  const reversalQ = useQuery({
    queryKey: ['mpesa-reversals'],
    queryFn: fetchReversals,
    staleTime: 30_000,
    enabled: tab === 'reversals',
  });
  const reconcileQ = useQuery({
    queryKey: ['mpesa-reconciliations'],
    queryFn: fetchReconciles,
    staleTime: 30_000,
    enabled: tab === 'reconciliation',
  });
  const fundingQ = useQuery({
    queryKey: ['treasury-external-funding'],
    queryFn: fetchFunding,
    staleTime: 60_000,
    enabled: tab === 'funding',
  });

  const balanceMut = useMutation({
    mutationFn: triggerBalance,
    onSuccess: async () => {
      await new Promise((resolve) => setTimeout(resolve, 35000));
      await qc.invalidateQueries({ queryKey: ['mpesa-balance'] });
    },
  });

  const reconcileMut = useMutation({
    mutationFn: triggerReconcile,
    onSuccess: (res) => {
      setReconcileMsg(
        `Checked ${res.transactionsChecked} transactions — ${res.mismatchesFound} mismatches, ${res.resolvedCount} resolved.`,
      );
      qc.invalidateQueries({ queryKey: ['mpesa-transactions'] });
      qc.invalidateQueries({ queryKey: ['mpesa-reconciliations'] });
    },
  });

  const balance = balanceQ.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Treasury"
        className="[&>div]:flex-row [&>div]:flex-wrap [&>div]:items-center [&>div]:justify-between"
        actions={
          canSend && (
            <Button
              onClick={() => {
                setTab('vendor-payments');
                setPaymentOpen(true);
              }}
            >
              <Send size={16} aria-hidden /> Send money
            </Button>
          )
        }
      />
      <Card>
        <CardContent className="p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">M-Pesa balances</h2>
            <Button
              variant="outline"
              size="sm"
              aria-label="Refresh balance"
              onClick={() => balanceMut.mutate()}
              loading={balanceMut.isPending}
            >
              <RefreshCw size={14} aria-hidden /> Refresh
            </Button>
          </div>
          <dl className="my-3 divide-y sm:grid sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {accounts.map(({ label, key }) => (
              <div
                key={key}
                className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 sm:block sm:px-4 sm:first:pl-0 sm:last:pr-0"
              >
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="break-all font-semibold tabular-nums sm:mt-1 sm:text-lg lg:text-xl">
                  {balanceQ.isLoading ? '…' : balance ? formatKES(balance[key]) : '—'}
                </dd>
              </div>
            ))}
          </dl>
          <p role="status" className="text-xs text-muted-foreground">
            {balanceMut.isPending
              ? 'Checking M-Pesa. This can take about 35 seconds.'
              : balanceMut.isError || balanceQ.isError
                ? 'Unable to refresh. Any balances shown may be out of date.'
                : balance?.queriedAt
                  ? 'Last updated ' + formatDateTime(balance.queriedAt)
                  : balanceQ.isLoading
                    ? 'Loading balances…'
                    : 'No balance available yet.'}
          </p>
        </CardContent>
      </Card>
      <WhatsAppPaymentApprovals />
      <Tabs value={tab} onValueChange={(v) => setTab(v as TreasurySection)}>
        <select
          aria-label="Treasury section"
          className="min-h-11 w-full rounded-md border bg-background px-3 text-sm font-medium xl:hidden"
          value={tab}
          onChange={(e) => setTab(e.target.value as TreasurySection)}
        >
          {visibleSections.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <TabsList aria-label="Treasury sections" className="hidden xl:flex">
          {visibleSections.map(([id, label]) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Transactions */}
        <TabsContent value="transactions">
          <PaginatedTable
            data={
              txQ.data
                ? { items: txQ.data.items, total: txQ.data.total, page, pageSize: 20, totalPages: txQ.data.totalPages }
                : null
            }
            isLoading={txQ.isLoading}
            isError={txQ.isError}
            error={txQ.error}
            columns={txColumns}
            onPageChange={setPage}
            emptyMessage="No transactions yet."
          />
        </TabsContent>

        {/* Reconciliation */}
        <TabsContent value="reconciliation" className="space-y-4">
          <Card>
            <CardContent className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="flex-1 space-y-1">
                <h3 className="font-semibold">Run reconciliation</h3>
                <p className="text-sm text-muted-foreground">
                  Check M-Pesa requests pending over 5 minutes and correct mismatches automatically.
                </p>
                {reconcileMsg && (
                  <Alert className="mt-2 border-green-200 bg-green-50/50">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <AlertDescription className="text-green-800">{reconcileMsg}</AlertDescription>
                  </Alert>
                )}
                {reconcileMut.isError && (
                  <Alert variant="destructive" className="mt-2">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Reconciliation failed</AlertTitle>
                    <AlertDescription>Check logs for details.</AlertDescription>
                  </Alert>
                )}
              </div>
              <Button className="shrink-0" onClick={() => reconcileMut.mutate()} loading={reconcileMut.isPending}>
                Run now
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-4">
              <CardTitle className="text-base">History</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <PaginatedTable
                data={singlePage(reconcileQ.data)}
                isLoading={reconcileQ.isLoading}
                isError={reconcileQ.isError}
                error={reconcileQ.error}
                onPageChange={() => {}}
                emptyMessage="No reconciliation runs yet."
                columns={[
                  {
                    key: 'started_at',
                    header: 'Started',
                    render: (run: ReconciliationRun) => formatDateTime(run.started_at),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (run: ReconciliationRun) => <StatusPill status={run.status} size="sm" />,
                  },
                  {
                    key: 'transactions_checked',
                    header: 'Checked',
                    render: (run: ReconciliationRun) => run.transactions_checked,
                  },
                  {
                    key: 'mismatches_found',
                    header: 'Mismatches',
                    render: (run: ReconciliationRun) => run.mismatches_found,
                  },
                  {
                    key: 'resolved_count',
                    header: 'Resolved',
                    className: 'font-medium text-green-700',
                    render: (run: ReconciliationRun) => run.resolved_count,
                  },
                  {
                    key: 'duration',
                    header: 'Duration',
                    className: 'text-muted-foreground',
                    render: reconciliationDuration,
                  },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Reversals */}
        <TabsContent value="reversals">
          <Card>
            <CardHeader className="py-4">
              <CardTitle className="text-base">Reversal history</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <PaginatedTable
                data={singlePage(reversalQ.data)}
                isLoading={reversalQ.isLoading}
                isError={reversalQ.isError}
                error={reversalQ.error}
                onPageChange={() => {}}
                emptyMessage="No reversals recorded."
                columns={[
                  {
                    key: 'original_receipt_number',
                    header: 'Original Receipt',
                    className: 'font-mono text-xs',
                    render: (r: ReversalRecord) => r.original_receipt_number,
                  },
                  {
                    key: 'amount',
                    header: 'Amount',
                    className: 'font-medium',
                    render: (r: ReversalRecord) => formatKES(r.amount),
                  },
                  {
                    key: 'remarks',
                    header: 'Remarks',
                    className: 'max-w-[180px]',
                    render: (r: ReversalRecord) => <ExpandableText>{r.remarks}</ExpandableText>,
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (r: ReversalRecord) => <StatusPill status={r.status} size="sm" />,
                  },
                  {
                    key: 'requested_by_name',
                    header: 'Requested By',
                    render: (r: ReversalRecord) => r.requested_by_name,
                  },
                  {
                    key: 'created_at',
                    header: 'Date',
                    className: 'text-muted-foreground',
                    render: (r: ReversalRecord) => formatDate(r.created_at),
                  },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* External funding — org → group disbursements received */}
        <TabsContent value="funding" className="space-y-4">
          <Card>
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="font-semibold">Partner funding</h3>
                  <p className="text-sm text-muted-foreground">Partner contributions are recorded automatically.</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs uppercase text-muted-foreground tracking-wide">Total received</p>
                  <p className="text-xl font-bold text-green-700">
                    {fundingQ.isLoading ? '…' : formatKES(fundingQ.data?.totalReceived ?? 0)}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4">
              <PaginatedTable
                data={singlePage(fundingQ.data?.items)}
                isLoading={fundingQ.isLoading}
                isError={fundingQ.isError}
                error={fundingQ.error}
                onPageChange={() => {}}
                emptyMessage="No external funding received yet."
                emptyDescription="When a partner organization disburses funds to this group, it appears here."
                columns={[
                  {
                    key: 'organization_name',
                    header: 'Organization',
                    className: 'font-medium',
                    render: (d: ExternalFundingItem) => d.organization_name,
                  },
                  {
                    key: 'program_name',
                    header: 'Program',
                    className: 'text-muted-foreground',
                    render: (d: ExternalFundingItem) => d.program_name ?? '—',
                  },
                  {
                    key: 'disbursement_type',
                    header: 'Type',
                    className: 'capitalize',
                    render: (d: ExternalFundingItem) => d.disbursement_type.replace(/_/g, ' '),
                  },
                  {
                    key: 'amount',
                    header: 'Amount',
                    className: 'font-medium',
                    render: (d: ExternalFundingItem) => formatKES(d.amount),
                  },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (d: ExternalFundingItem) => <StatusPill status={d.status} size="sm" />,
                  },
                  {
                    key: 'reference',
                    header: 'Reference',
                    className: 'font-mono text-xs',
                    render: (d: ExternalFundingItem) => d.reference,
                  },
                  {
                    key: 'created_at',
                    header: 'Date',
                    className: 'text-muted-foreground',
                    render: (d: ExternalFundingItem) => formatDate(d.created_at),
                  },
                ]}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="bank-accounts">
          <BankAccountsTab />
        </TabsContent>

        <TabsContent value="settlements">
          <SettlementsTab />
        </TabsContent>

        <TabsContent value="vendor-payments">
          {canSend && <VendorPaymentsTab createOpen={paymentOpen} setCreateOpen={setPaymentOpen} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ─── Bank Accounts tab ─────────────────────────────────────────────────────

function BankAccountsTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [bankName, setBankName] = useState('');
  const [shortcode, setShortcode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [label, setLabel] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; action: 'activate' | 'disable' } | null>(null);
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const listQ = useQuery({
    queryKey: ['treasury-bank-accounts'],
    queryFn: () => api.get<BankAccountRow[]>('/treasury/bank-accounts'),
    staleTime: 30_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['treasury-bank-accounts'] });

  const createMut = useMutation({
    mutationFn: () =>
      api.post('/treasury/bank-accounts', {
        bankName,
        shortcode,
        accountNumber,
        label: label || undefined,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setBankName('');
      setShortcode('');
      setAccountNumber('');
      setLabel('');
      invalidate();
      toast({ title: 'Bank account submitted', description: 'Awaiting a second officer’s activation.' });
    },
    onError: (err) =>
      toast({ variant: 'destructive', title: 'Failed to add bank account', description: getErrorMessage(err) }),
  });

  const actionMut = useMutation({
    mutationFn: (args: { id: string; action: 'activate' | 'reject' | 'disable'; reason?: string }) =>
      api.post(`/treasury/bank-accounts/${args.id}`, { action: args.action, reason: args.reason }),
    onSuccess: () => {
      invalidate();
      toast({ title: 'Bank account updated' });
    },
    onError: (err) => toast({ variant: 'destructive', title: 'Action failed', description: getErrorMessage(err) }),
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus size={15} /> Add bank account
        </Button>
      </div>

      <Card>
        <CardContent className="p-4">
          <PaginatedTable
            data={singlePage(listQ.data)}
            isLoading={listQ.isLoading}
            isError={listQ.isError}
            error={listQ.error}
            onPageChange={() => {}}
            emptyMessage="No bank accounts registered."
            emptyDescription="Add one to enable M-Pesa float settlements to a real bank account."
            columns={[
              {
                key: 'bank_name',
                header: 'Bank',
                className: 'font-medium',
                render: (r: BankAccountRow) => r.bank_name,
              },
              {
                key: 'shortcode',
                header: 'Shortcode',
                className: 'font-mono text-xs',
                render: (r: BankAccountRow) => r.shortcode,
              },
              {
                key: 'account_number',
                header: 'Account No.',
                className: 'font-mono text-xs',
                render: (r: BankAccountRow) => r.account_number,
              },
              {
                key: 'label',
                header: 'Label',
                className: 'text-muted-foreground',
                render: (r: BankAccountRow) => r.label ?? '—',
              },
              {
                key: 'status',
                header: 'Status',
                render: (r: BankAccountRow) => <StatusPill status={r.status} size="sm" />,
              },
              {
                key: 'created_at',
                header: 'Added',
                className: 'text-muted-foreground',
                render: (r: BankAccountRow) => formatDate(r.created_at),
              },
              {
                key: 'actions',
                header: '',
                render: (r: BankAccountRow) => (
                  <div className="flex gap-2 justify-end">
                    {r.status === 'pending_approval' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmTarget({ id: r.id, action: 'activate' })}
                        >
                          Activate
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive"
                          onClick={() => setRejectTarget(r.id)}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {r.status === 'active' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setConfirmTarget({ id: r.id, action: 'disable' })}
                      >
                        Disable
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add bank account</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Bank name</Label>
              <Input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Equity Bank" />
            </div>
            <div className="space-y-1">
              <Label>Bank shortcode</Label>
              <Input value={shortcode} onChange={(e) => setShortcode(e.target.value)} placeholder="e.g. 247247" />
            </div>
            <div className="space-y-1">
              <Label>Account number</Label>
              <Input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Label (optional)</Label>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Main settlement account"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => createMut.mutate()}
              loading={createMut.isPending}
              disabled={!bankName || !shortcode || !accountNumber}
            >
              Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmTarget}
        onOpenChange={(o) => !o && setConfirmTarget(null)}
        title={confirmTarget?.action === 'activate' ? 'Activate bank account' : 'Disable bank account'}
        description={
          confirmTarget?.action === 'activate'
            ? 'This confirms the bank details are correct. Once active, this account becomes a valid settlement destination.'
            : 'This account will no longer be available for new settlements.'
        }
        confirmLabel={confirmTarget?.action === 'activate' ? 'Activate' : 'Disable'}
        onConfirm={async () => {
          if (confirmTarget) await actionMut.mutateAsync({ id: confirmTarget.id, action: confirmTarget.action });
        }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(o) => {
          if (!o) {
            setRejectTarget(null);
            setRejectReason('');
          }
        }}
        title="Reject bank account"
        variant="danger"
        description={
          <div className="space-y-2">
            <p>Why is this being rejected?</p>
            <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Reason" />
          </div>
        }
        confirmLabel="Reject"
        onConfirm={async () => {
          if (rejectTarget && rejectReason)
            await actionMut.mutateAsync({ id: rejectTarget, action: 'reject', reason: rejectReason });
        }}
      />
    </div>
  );
}

// ─── Settlements tab ───────────────────────────────────────────────────────

function SettlementsTab() {
  const { user } = useAuth();
  if (!isTenantUser(user)) return null;
  return <SettlementForm key={JSON.stringify([user.groupId, user.id])} groupId={user.groupId} officerId={user.id} />;
}

function SettlementForm({ groupId, officerId }: { groupId: string; officerId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [bankAccountId, setBankAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [approveTarget, setApproveTarget] = useState<SettlementRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const listQ = useQuery({
    queryKey: ['treasury-settlements', groupId, officerId],
    queryFn: () => api.get<SettlementRow[]>('/treasury/settlements'),
    staleTime: 30_000,
  });
  const banksQ = useQuery({
    queryKey: ['treasury-bank-accounts', groupId, officerId],
    queryFn: () => api.get<BankAccountRow[]>('/treasury/bank-accounts'),
    staleTime: 60_000,
  });
  const activeBanks = (banksQ.data ?? []).filter((b) => b.status === 'active');

  const invalidate = () => qc.invalidateQueries({ queryKey: ['treasury-settlements', groupId, officerId] });

  const pending = useRef(new Map<string, string>());
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const createMut = useMutation({
    mutationFn: async (body: { bankAccountId: string; amount: number }) => {
      const attempt = await settlementAttempt(pending.current, groupId, officerId, body);
      setSessionUnavailable(!attempt.persistent);
      const result = await api.post('/treasury/settlements', body, { headers: { 'Idempotency-Key': attempt.key } });
      attempt.confirm();
      return result;
    },
    onSuccess: () => {
      setCreateOpen(false);
      setBankAccountId('');
      setAmount('');
      invalidate();
      toast({ title: 'Settlement requested', description: 'Funds reserved. Check Treasury for required approvals.' });
    },
    // A lost response can follow a committed reservation. Refresh the list
    // without clearing the original attempt or claiming the request failed.
    onError: () => {
      void invalidate();
    },
  });

  const actionMut = useMutation({
    mutationFn: (args: { id: string; action: 'approve' | 'reject'; reason?: string }) =>
      api.post(`/treasury/settlements/${args.id}`, { action: args.action, reason: args.reason }),
    onSuccess: () => {
      invalidate();
      toast({ title: 'Settlement updated' });
    },
    onError: (err) => toast({ variant: 'destructive', title: 'Action failed', description: getErrorMessage(err) }),
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setCreateOpen(true)} disabled={activeBanks.length === 0}>
          <Plus size={15} /> Request settlement
        </Button>
      </div>

      {activeBanks.length === 0 && !banksQ.isLoading && (
        <p className="text-sm text-muted-foreground bg-muted/40 border rounded-lg px-4 py-3">
          Add and activate a bank account first — settlements can only be sent to an active destination.
        </p>
      )}

      <Card>
        <CardContent className="p-4">
          <PaginatedTable
            data={singlePage(listQ.data)}
            isLoading={listQ.isLoading}
            isError={listQ.isError}
            error={listQ.error}
            onPageChange={() => {}}
            emptyMessage="No settlements yet."
            emptyDescription="Sweep M-Pesa float to the group's bank account."
            columns={[
              {
                key: 'bank_name',
                header: 'Destination',
                className: 'font-medium',
                render: (r: SettlementRow) => r.bank_name ?? '—',
              },
              {
                key: 'amount',
                header: 'Amount',
                className: 'font-medium',
                render: (r: SettlementRow) => formatKES(r.amount),
              },
              {
                key: 'status',
                header: 'Status',
                render: (r: SettlementRow) => (
                  <div>
                    <StatusPill status={r.status} size="sm" />
                    {r.failure_reason && (
                      <ExpandableText lines={2} className="text-[10px] text-destructive mt-0.5 max-w-[180px]">
                        {r.failure_reason}
                      </ExpandableText>
                    )}
                  </div>
                ),
              },
              {
                key: 'requested_at',
                header: 'Requested',
                className: 'text-muted-foreground',
                render: (r: SettlementRow) => formatDate(r.requested_at),
              },
              {
                key: 'completed_at',
                header: 'Completed',
                className: 'text-muted-foreground',
                render: (r: SettlementRow) => (r.completed_at ? formatDate(r.completed_at) : '—'),
              },
              {
                key: 'actions',
                header: '',
                render: (r: SettlementRow) =>
                  r.status === 'pending_approval' ? (
                    <div className="flex gap-2 justify-end">
                      <Button size="sm" variant="outline" onClick={() => setApproveTarget(r)}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive"
                        onClick={() => setRejectTarget(r.id)}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        </CardContent>
      </Card>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!createMut.isPending) setCreateOpen(open);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Request settlement</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Destination bank account</Label>
              <select
                className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm"
                disabled={createMut.isPending}
                value={bankAccountId}
                onChange={(e) => setBankAccountId(e.target.value)}
              >
                <option value="">Select an account…</option>
                {activeBanks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bank_name} — {b.account_number}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label>Amount (KES, minimum {DEFAULT_MIN_WITHDRAWAL_KES})</Label>
              <Input
                disabled={createMut.isPending}
                type="number"
                min={DEFAULT_MIN_WITHDRAWAL_KES}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            {createMut.isError && (
              <p role="alert" className="text-sm text-destructive">
                {createMut.error instanceof ApiError && createMut.error.status < 500
                  ? getErrorMessage(createMut.error)
                  : 'We could not confirm the settlement. Funds may already be reserved. Retry with the same details here, or check Settlements before starting a new request. Changing the account or amount starts a new request.'}
                {sessionUnavailable &&
                  ' Retry protection is limited to this form. Check Settlements before retrying after leaving it.'}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Funds are reserved on request. The sweep only reaches M-Pesa after a second officer approves.
            </p>
          </div>
          <DialogFooter>
            <Button disabled={createMut.isPending} variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                createMut.mutate({ bankAccountId, amount: Number(amount) });
              }}
              loading={createMut.isPending}
              disabled={
                !bankAccountId || !Number.isFinite(Number(amount)) || Number(amount) < DEFAULT_MIN_WITHDRAWAL_KES
              }
            >
              Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MoneyActionDialog
        open={!!approveTarget}
        onOpenChange={(o) => !o && setApproveTarget(null)}
        title="Approve settlement"
        amount={approveTarget ? Number(approveTarget.amount) : 0}
        details={
          approveTarget
            ? [
                { label: 'Destination', value: approveTarget.bank_name ?? '—' },
                { label: 'Requested', value: formatDate(approveTarget.requested_at) },
              ]
            : []
        }
        warning="Approving sends this sweep to M-Pesa immediately. It cannot be recalled."
        confirmLabel="Approve & send"
        onConfirm={async () => {
          if (approveTarget) await actionMut.mutateAsync({ id: approveTarget.id, action: 'approve' });
        }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(o) => {
          if (!o) {
            setRejectTarget(null);
            setRejectReason('');
          }
        }}
        title="Reject settlement"
        variant="danger"
        description={
          <div className="space-y-2">
            <p>Why is this being rejected? The reserved funds are released.</p>
            <Input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason (min 5 chars)"
            />
          </div>
        }
        confirmLabel="Reject"
        onConfirm={async () => {
          if (rejectTarget && rejectReason.length >= 5)
            await actionMut.mutateAsync({ id: rejectTarget, action: 'reject', reason: rejectReason });
        }}
      />
    </div>
  );
}

// ─── Vendor Payments tab ───────────────────────────────────────────────────

function VendorPaymentsTab({
  createOpen,
  setCreateOpen,
}: {
  createOpen: boolean;
  setCreateOpen: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const isChair = isTenantUser(user) && user.groupRole === 'chairperson';
  const canManage = useHasPermission('treasury.manage');
  const eligible = (r: VendorPaymentRow) =>
    Number.isSafeInteger(Number(r.amount)) && Number(r.amount) >= DEFAULT_MIN_WITHDRAWAL_KES;
  const qc = useQueryClient();
  const { toast } = useToast();
  const [review, setReview] = useState(false);
  const [attempt, setAttempt] = useState<TreasuryAttempt | null>(null);
  const [method, setMethod] = useState<(typeof vendorPaymentMethods)[number]['value']>('b2c');
  const usesPhone = method !== 'b2b';
  const [payeeName, setPayeeName] = useState('');
  const [payeePhone, setPayeePhone] = useState('');
  const [b2bCommand, setB2bCommand] = useState('BusinessPayBill');
  const [payeeShortcode, setPayeeShortcode] = useState('');
  const [payeeAccount, setPayeeAccount] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [approveTarget, setApproveTarget] = useState<VendorPaymentRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const listQ = useQuery({
    queryKey: ['treasury-vendor-payments'],
    queryFn: () => api.get<VendorPaymentRow[]>('/treasury/vendor-payments'),
    staleTime: 30_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['treasury-vendor-payments'] });

  const createMut = useMutation({
    mutationFn: (key: string) =>
      api.post(
        '/treasury/vendor-payments',
        usesPhone
          ? {
              channel: 'b2c',
              payToPochi: method === 'pochi',
              payeeName,
              payeePhone,
              amount: Number(amount),
              description: description || undefined,
            }
          : {
              channel: 'b2b',
              payeeName,
              b2bCommand,
              payeeShortcode,
              payeeAccount,
              amount: Number(amount),
              description: description || undefined,
            },
        { headers: { 'Idempotency-Key': key } },
      ),
    onSuccess: () => {
      setReview(false);
      setAttempt(null);
      setCreateOpen(false);
      setPayeeName('');
      setPayeePhone('');
      setB2bCommand('BusinessPayBill');
      setPayeeShortcode('');
      setPayeeAccount('');
      setAmount('');
      setDescription('');
      invalidate();
      toast({
        title: 'Vendor payment requested',
        description: 'Funds reserved. Check Treasury for required approvals.',
      });
    },
    onError: (err) =>
      toast({ variant: 'destructive', title: 'Failed to request payment', description: getErrorMessage(err) }),
  });

  const actionMut = useMutation({
    mutationFn: (args: { id: string; action: 'approve' | 'reject'; reason?: string }) =>
      api.post(`/treasury/vendor-payments/${args.id}`, { action: args.action, reason: args.reason }),
    onSuccess: () => {
      invalidate();
      toast({ title: 'Vendor payment updated' });
    },
    onError: (err) => toast({ variant: 'destructive', title: 'Action failed', description: getErrorMessage(err) }),
  });

  const destination = (r: VendorPaymentRow) =>
    r.channel === 'b2c' ? (r.payee_phone ?? '—') : `${r.payee_shortcode ?? '—'} / ${r.payee_account ?? '—'}`;

  const phoneError =
    usesPhone && payeePhone && !isValidKenyanPhone(payeePhone)
      ? 'Enter a Kenyan mobile number, for example 0712345678.'
      : undefined;
  const codeError =
    !usesPhone && payeeShortcode && !/^\d{3,10}$/.test(payeeShortcode)
      ? 'Enter a shortcode with 3 to 10 digits.'
      : undefined;
  const amountError =
    amount && (!Number.isSafeInteger(Number(amount)) || Number(amount) < DEFAULT_MIN_WITHDRAWAL_KES)
      ? `Enter at least KES ${DEFAULT_MIN_WITHDRAWAL_KES} in whole shillings.`
      : undefined;
  const phonePolicyError =
    usesPhone &&
    (!isChair
      ? 'Only the group chairperson can make vendor phone payments.'
      : Number(amount) >= VENDOR_B2C_PLATFORM_REVIEW_KES
        ? 'Contact Kitabu Yetu for review of vendor phone payouts of KES 10,000 or more.'
        : undefined);
  const canReview =
    !phonePolicyError &&
    payeeName.trim() &&
    amount &&
    !amountError &&
    !phoneError &&
    !codeError &&
    (usesPhone ? !!payeePhone : !!payeeShortcode && !!payeeAccount.trim());
  const openReview = () => {
    const details = JSON.stringify([
      method,
      payeeName,
      payeePhone,
      b2bCommand,
      payeeShortcode,
      payeeAccount,
      amount,
      description,
    ]);
    setAttempt(treasuryAttempt(attempt, details));
    createMut.reset();
    setReview(true);
  };
  const closePayment = () => {
    if (createMut.isPending) return;
    setReview(false);
    setCreateOpen(false);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4">
          <PaginatedTable
            data={singlePage(listQ.data)}
            isLoading={listQ.isLoading}
            isError={listQ.isError}
            error={listQ.error}
            onPageChange={() => {}}
            emptyMessage="No vendor payments yet."
            emptyDescription="Pay suppliers directly from the group's M-Pesa float."
            columns={[
              {
                key: 'payee_name',
                header: 'Payee',
                className: 'font-medium',
                render: (r: VendorPaymentRow) => r.payee_name,
              },
              {
                key: 'channel',
                header: 'Channel',
                render: (r: VendorPaymentRow) => (
                  <Badge variant="outline" className="uppercase text-[10px]">
                    {vendorPaymentChannelLabel(r)}
                  </Badge>
                ),
              },
              { key: 'destination', header: 'Destination', className: 'font-mono text-xs', render: destination },
              {
                key: 'amount',
                header: 'Amount',
                className: 'font-medium',
                render: (r: VendorPaymentRow) => formatKES(r.amount),
              },
              {
                key: 'status',
                header: 'Status',
                render: (r: VendorPaymentRow) => (
                  <div>
                    <StatusPill
                      label={r.status === 'timed_out' ? 'Needs verification' : undefined}
                      status={r.status}
                      size="sm"
                    />
                    {r.status === 'pending_approval' && (
                      <p>
                        {eligible(r)
                          ? r.channel === 'b2c'
                            ? Number(r.amount) >= VENDOR_B2C_PLATFORM_REVIEW_KES
                              ? 'Kitabu Yetu review required. Contact support.'
                              : 'Awaiting confirmation by the chairperson who requested this payout.'
                            : 'Awaiting a different Treasury officer.'
                          : `Below minimum or fractional. A second officer must reject this request. New minimum KES ${DEFAULT_MIN_WITHDRAWAL_KES}.`}
                      </p>
                    )}
                    {r.status === 'approved' && <p>Approved. Awaiting dispatch.</p>}
                    {r.status === 'processing' && (
                      <p>
                        {r.daraja_conversation_id
                          ? 'M-Pesa acknowledged. Awaiting result.'
                          : 'Dispatch in progress. Do not resend.'}
                      </p>
                    )}
                    {r.failure_reason && (
                      <ExpandableText lines={2} className="text-[10px] text-destructive mt-0.5 max-w-[180px]">
                        {r.failure_reason}
                      </ExpandableText>
                    )}
                  </div>
                ),
              },
              {
                key: 'requested_at',
                header: 'Requested',
                className: 'text-muted-foreground',
                render: (r: VendorPaymentRow) => formatDate(r.requested_at),
              },
              {
                key: 'actions',
                header: '',
                render: (r: VendorPaymentRow) =>
                  r.status === 'pending_approval' &&
                  canManage &&
                  isTenantUser(user) &&
                  r.requested_by &&
                  (user.id !== r.requested_by || (r.channel === 'b2c' && isChair)) ? (
                    <div className="flex gap-2 justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !eligible(r) ||
                          (r.channel === 'b2c' &&
                            (!isChair ||
                              user.id !== r.requested_by ||
                              Number(r.amount) >= VENDOR_B2C_PLATFORM_REVIEW_KES))
                        }
                        onClick={() => setApproveTarget(r)}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive"
                        disabled={user.id === r.requested_by}
                        onClick={() => setRejectTarget(r.id)}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        </CardContent>
      </Card>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) closePayment();
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{review ? 'Review payment' : 'Send money'}</DialogTitle>
            <p className="text-sm text-muted-foreground">
              Submitting reserves group funds. M-Pesa sends the payment after the required approvals.
            </p>
          </DialogHeader>
          {review && attempt ? (
            <>
              <div role="status" className="space-y-2 rounded-lg bg-muted p-4 [overflow-wrap:anywhere]">
                <p className="text-xl font-semibold">{formatKES(Number(amount))}</p>
                <p>{payeeName}</p>
                <p>
                  {method === 'pochi'
                    ? 'Pochi la Biashara'
                    : method === 'b2c'
                      ? 'Phone'
                      : b2bCommand === 'BusinessBuyGoods'
                        ? 'Till'
                        : b2bCommand === 'BusinessPayBill'
                          ? 'PayBill'
                          : 'B2C top-up'}{' '}
                  · {usesPhone ? payeePhone : payeeShortcode}
                </p>
                {!usesPhone && <p>Reference · {payeeAccount}</p>}
                {description && <p>{description}</p>}
              </div>
              {createMut.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {getErrorMessage(createMut.error)}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" disabled={createMut.isPending} onClick={() => setReview(false)}>
                  Edit details
                </Button>
                <Button onClick={() => createMut.mutate(attempt.key)} loading={createMut.isPending}>
                  Submit for approval
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <div className="space-y-1">
                  <p className="text-sm font-medium">Channel</p>
                  <div className="flex flex-wrap gap-2">
                    {vendorPaymentMethods.map(({ value, label }) => (
                      <Button
                        key={value}
                        type="button"
                        size="sm"
                        className="min-h-11 flex-1"
                        variant={method === value ? 'default' : 'outline'}
                        aria-pressed={method === value}
                        onClick={() => setMethod(value)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="send-name">Payee name</Label>
                  <Input
                    id="send-name"
                    maxLength={200}
                    value={payeeName}
                    onChange={(e) => setPayeeName(e.target.value)}
                  />
                </div>
                {usesPhone ? (
                  <div className="space-y-1">
                    <Label htmlFor="send-phone">
                      {method === 'pochi' ? 'Phone registered for Pochi la Biashara' : 'Payee phone'}
                    </Label>
                    <Input
                      id="send-phone"
                      error={phoneError}
                      type="tel"
                      value={payeePhone}
                      onChange={(e) => setPayeePhone(e.target.value)}
                      placeholder="0712345678"
                    />
                  </div>
                ) : (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="business-method">Business payment method</Label>
                      <select
                        id="business-method"
                        className="w-full rounded-md border bg-background p-2 text-sm"
                        value={b2bCommand}
                        onChange={(e) => setB2bCommand(e.target.value)}
                      >
                        <option value="BusinessPayBill">PayBill</option>
                        <option value="BusinessBuyGoods">Buy Goods (till)</option>
                        <option value="B2CAccountTopUp">Top up a verified B2C account</option>
                      </select>
                      {b2bCommand === 'B2CAccountTopUp' && (
                        <p className="text-sm text-muted-foreground">
                          Use the shortcode and reference registered for your group’s B2C account. Both officers must
                          confirm in WhatsApp.
                        </p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="send-code">Business shortcode</Label>
                      <Input
                        id="send-code"
                        error={codeError}
                        inputMode="numeric"
                        maxLength={20}
                        value={payeeShortcode}
                        onChange={(e) => setPayeeShortcode(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="send-reference">Account number or payment reference</Label>
                      <Input
                        id="send-reference"
                        maxLength={20}
                        value={payeeAccount}
                        onChange={(e) => setPayeeAccount(e.target.value)}
                      />
                    </div>
                  </>
                )}
                <div className="space-y-1">
                  <Label htmlFor="send-amount">Amount (KES, minimum {DEFAULT_MIN_WITHDRAWAL_KES})</Label>
                  <Input
                    id="send-amount"
                    error={phonePolicyError || amountError || undefined}
                    inputMode="decimal"
                    type="number"
                    min={DEFAULT_MIN_WITHDRAWAL_KES}
                    step={1}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="send-description">Description (optional)</Label>
                  <Input
                    id="send-description"
                    maxLength={1000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={closePayment}>
                  Cancel
                </Button>
                <Button onClick={openReview} disabled={!canReview}>
                  Review payment
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <MoneyActionDialog
        open={!!approveTarget}
        onOpenChange={(o) => !o && setApproveTarget(null)}
        title="Approve vendor payment"
        amount={approveTarget ? Number(approveTarget.amount) : 0}
        details={
          approveTarget
            ? [
                { label: 'Payee', value: approveTarget.payee_name },
                { label: 'Channel', value: vendorPaymentChannelLabel(approveTarget) },
                { label: 'Destination', value: destination(approveTarget) },
              ]
            : []
        }
        warning="Approving sends this payment to M-Pesa immediately. It cannot be recalled."
        confirmLabel="Approve & send"
        onConfirm={async () => {
          if (approveTarget) await actionMut.mutateAsync({ id: approveTarget.id, action: 'approve' });
        }}
      />

      <ConfirmDialog
        open={!!rejectTarget}
        onOpenChange={(o) => {
          if (!o) {
            setRejectTarget(null);
            setRejectReason('');
          }
        }}
        title="Reject vendor payment"
        variant="danger"
        description={
          <div className="space-y-2">
            <p>Why is this being rejected? The reserved funds are released.</p>
            <Input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason (min 5 chars)"
            />
          </div>
        }
        confirmLabel="Reject"
        onConfirm={async () => {
          if (rejectTarget && rejectReason.length >= 5)
            await actionMut.mutateAsync({ id: rejectTarget, action: 'reject', reason: rejectReason });
        }}
      />
    </div>
  );
}
