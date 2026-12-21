'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Inbox, RefreshCw, AlertTriangle, ArrowRightLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PaginatedTable } from '@/components/shared/paginated-table';
import { PageHeader } from '@/components/shared/page-header';
import { StatusPill } from '@/components/shared/status-pill';
import type { Tone } from '@/lib/ui/tokens';
import { api } from '@/lib/api/client';
import { formatKES, formatDate } from '@/lib/utils';
import type { PaginatedResult } from '@/types/db.types';

interface MpesaTxn {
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

const TYPES = ['', 'stk_push', 'c2b', 'b2c', 'b2b', 'reversal', 'balance_query', 'transaction_status'];
const STATUSES = ['', 'initiated', 'pending', 'completed', 'failed', 'timeout', 'cancelled', 'reversed'];

// completed/pending/failed/cancelled/reversed are already mapped by
// STATUS_TONE; initiated and timeout are M-Pesa-specific and need an
// explicit override.
const MPESA_STATUS_TONE: Record<string, Tone> = {
  initiated: 'pending',
  timeout: 'negative',
};

export default function MpesaPage() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [phone, setPhone] = useState('');

  const qs = new URLSearchParams({ page: String(page), limit: '25' });
  if (type) qs.set('type', type);
  if (status) qs.set('status', status);
  if (phone) qs.set('phone', phone);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<PaginatedResult<MpesaTxn>>({
    queryKey: ['mpesa', 'transactions', page, type, status, phone],
    queryFn: () => api.get<PaginatedResult<MpesaTxn>>(`/mpesa/transactions?${qs.toString()}`),
  });

  const columns = [
    {
      key: 'type',
      header: 'Type',
      render: (r: MpesaTxn) => (
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="uppercase text-[10px]">
            {r.transaction_type}
          </Badge>
          <span className={`text-[10px] ${r.direction === 'inbound' ? 'text-green-600' : 'text-amber-600'}`}>
            {r.direction === 'inbound' ? '↓ in' : '↑ out'}
          </span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (r: MpesaTxn) => <span className="font-semibold">{formatKES(Number(r.amount))}</span>,
    },
    { key: 'phone', header: 'Phone', render: (r: MpesaTxn) => r.phone_number ?? '—' },
    {
      key: 'receipt',
      header: 'Receipt',
      render: (r: MpesaTxn) => r.mpesa_receipt_number ?? <span className="text-muted-foreground">—</span>,
    },
    { key: 'ref', header: 'Reference', render: (r: MpesaTxn) => r.reference ?? '—' },
    {
      key: 'status',
      header: 'Status',
      render: (r: MpesaTxn) => (
        <div>
          <StatusPill status={r.status} tone={MPESA_STATUS_TONE[r.status]} size="sm" />
          {r.failure_reason && (
            <p className="text-[10px] text-destructive mt-0.5 max-w-[180px] truncate">{r.failure_reason}</p>
          )}
        </div>
      ),
    },
    { key: 'date', header: 'Date', render: (r: MpesaTxn) => formatDate(r.completed_at ?? r.created_at) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="M-Pesa transactions"
        description={`${data?.total ?? 0} records`}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/mpesa/unrouted">
                <Inbox size={15} className="mr-2" /> Unrouted
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/mpesa/reallocations">
                <ArrowRightLeft size={15} className="mr-2" /> Corrections
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/mpesa/reconciliations">
                <AlertTriangle size={15} className="mr-2" /> Reconciliations
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label="Refresh M-Pesa transactions"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RefreshCw size={15} className={isFetching ? 'animate-spin' : ''} />
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap gap-2 items-end">
        <div className="space-y-1">
          <label htmlFor="mpesa-filter-type" className="text-xs text-muted-foreground">
            Type
          </label>
          <select
            id="mpesa-filter-type"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
            className="flex h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t || 'All types'}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="mpesa-filter-status" className="text-xs text-muted-foreground">
            Status
          </label>
          <select
            id="mpesa-filter-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="flex h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s || 'All statuses'}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="mpesa-filter-phone" className="text-xs text-muted-foreground">
            Phone
          </label>
          <Input
            id="mpesa-filter-phone"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              setPage(1);
            }}
            placeholder="2547…"
            className="h-9 w-40"
          />
        </div>
      </div>

      <PaginatedTable
        data={data}
        isLoading={isLoading}
        isError={isError}
        error={error}
        columns={columns}
        onPageChange={setPage}
        emptyMessage="No M-Pesa transactions match these filters"
      />
    </div>
  );
}
