'use client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminFetch } from '@/hooks/use-admin';
import { useToast } from '@/hooks/use-toast';
import { buildQuery, getErrorMessage } from '@/lib/utils';
import type { ReviewPage, Source, SourceWrite, ReviewWrite } from '@/lib/opportunity-review';

const path = '/api/admin/ecosystem/opportunities';
const key = ['admin', 'ecosystem', 'opportunity-review'];

export function useSources() {
  return useQuery({ queryKey: [...key, 'sources'], queryFn: () => adminFetch<Source[]>(path + '/sources') });
}
export function useQueue(filters: { status: string; source: string; search: string; page: number }) {
  return useQuery({
    queryKey: [...key, 'imports', filters],
    queryFn: () => adminFetch<ReviewPage>(path + '/imports' + buildQuery(filters)),
    refetchInterval: 60000,
  });
}
export function useReviewMutation(onSaved?: () => void) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (json: SourceWrite | ReviewWrite) =>
      adminFetch(path + ('source' in json ? '/sources' : '/imports'), { method: 'POST', json }),
    onSuccess: (_, payload) => {
      toast({
        title:
          'source' in payload
            ? 'Source saved'
            : payload.action === 'approve'
              ? 'Approved for future publication'
              : 'Review queue updated',
      });
      onSaved?.();
    },
    onError: (e) => toast({ variant: 'destructive', title: 'Could not save', description: getErrorMessage(e) }),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}
