import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { buildQuery } from '@/lib/utils';
import type {
  welfareService,
  CreateWelfareRequestPayload,
  ReviewWelfareRequestPayload,
  RecordWelfarePoolPayload,
} from '@/lib/services/welfare.service';
import type { PaginatedResult } from '@/types/db.types';

const BASE = '/welfare';

export interface WelfareRequestRow {
  payout_status: string | null;
  approvals_required: number;
  voted: boolean;
  proposed_amount: string | null;
  beneficiary_id: string | null;
  beneficiary_name: string | null;
  id: string;
  member_id: string;
  request_type: string;
  title: string;
  description: string | null;
  amount_requested: string;
  amount_approved: string | null;
  amount_disbursed: string | null;
  status: string;
  priority: string;
  member_name: string;
  member_phone?: string;
  approved_by_name?: string | null;
  disbursed_by_name?: string | null;
  reviewed_at: string | null;
  approved_at: string | null;
  disbursed_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  notes: string | null;
  created_at: string;
}

export type WelfarePoolSummary = Awaited<ReturnType<typeof welfareService.getPoolSummary>>;

export interface WelfarePoolResponse {
  summary: WelfarePoolSummary;
  contributions?: {
    items: {
      confirmed: boolean;
      id: string;
      member_name: string;
      amount: string;
      created_at: string;
      mpesa_receipt_number: string | null;
    }[];
    totalPages: number;
    total: number;
  };
}

export function useWelfareHistory(
  groupId: string,
  memberId: string,
  page: number,
  schemeId: string | undefined,
  manage = false,
) {
  return useQuery({
    queryKey: ['welfare', 'history', groupId, memberId, page, schemeId, manage],
    queryFn: () =>
      api.get<WelfarePoolResponse>(
        `${BASE}/pool?includeContributions=true&page=${page}&limit=10${schemeId ? '&schemeId=' + schemeId : ''}`,
      ),
    enabled: Boolean(groupId && memberId && page),
  });
}

export const welfareKeys = {
  all: ['welfare'] as const,
  list: (p?: Record<string, unknown>) => [...welfareKeys.all, 'list', p] as const,
  detail: (id: string) => [...welfareKeys.all, id] as const,
  pool: ['welfare', 'pool'] as const,
};

export function useWelfareRequests(params?: Record<string, unknown>, opts?: { enabled?: boolean; scope?: string }) {
  return useQuery({
    queryKey: [...welfareKeys.list(params), opts?.scope],
    queryFn: () => api.get<PaginatedResult<WelfareRequestRow>>(`${BASE}${buildQuery(params ?? {})}`),
    enabled: opts?.enabled,
  });
}

export function useWelfareRequest(id: string) {
  return useQuery({
    queryKey: welfareKeys.detail(id),
    queryFn: () => api.get<WelfareRequestRow>(`${BASE}/${id}`),
    enabled: !!id,
  });
}

export function useCreateWelfareRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateWelfareRequestPayload) => api.post<WelfareRequestRow>(BASE, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: welfareKeys.all }),
  });
}

export function useReviewWelfareRequest(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReviewWelfareRequestPayload) => api.patch<WelfareRequestRow>(`${BASE}/${id}`, body),
    onSuccess: () => {
      return qc.invalidateQueries({ queryKey: welfareKeys.all });
    },
  });
}

export function useWelfarePool(opts?: { enabled?: boolean; schemeId?: string; groupId?: string }) {
  return useQuery({
    queryKey: [...welfareKeys.pool, opts?.groupId, opts?.schemeId],
    queryFn: () =>
      api.get<WelfarePoolResponse>(`${BASE}/pool${buildQuery(opts?.schemeId ? { schemeId: opts.schemeId } : {})}`),
    enabled: opts?.enabled,
  });
}

export function useRecordWelfarePoolContribution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RecordWelfarePoolPayload) => api.post<unknown>(`${BASE}/pool`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: welfareKeys.pool }),
  });
}
