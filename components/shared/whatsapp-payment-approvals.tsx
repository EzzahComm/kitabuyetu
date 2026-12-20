'use client';

import { useQuery, useMutation } from '@tanstack/react-query';
import { useAuth, isTenantUser } from '@/lib/auth/context';
import { api } from '@/lib/api/client';
import { useToast } from '@/hooks/use-toast';
import { formatKES, getErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type Office = 'chairperson' | 'treasurer';
type Review = {
  id: string;
  reference: string;
  kind: string;
  amount: string;
  gross: string;
  destination: string;
  rail: 'B2C' | 'B2B';
  command: string;
  account: string | null;
  environment: 'sandbox' | 'production';
  office: Office;
  confirmed: Office[];
};
const endpoint = '/treasury/whatsapp-approvals';

export function WhatsAppPaymentApprovals() {
  const { user } = useAuth();
  const { toast } = useToast();
  const tenant = user && isTenantUser(user) ? user : null;
  const enabled = tenant?.groupRole === 'chairperson' || tenant?.groupRole === 'treasurer';
  const reviews = useQuery({
    queryKey: ['whatsapp-approvals', tenant?.groupId, tenant?.id, tenant?.groupRole],
    enabled,
    queryFn: () => api.get<Review[]>(endpoint),
    refetchOnWindowFocus: 'always',
    refetchInterval: (q) => (q.state.data?.length ? 15000 : 60000),
    gcTime: 0,
  });
  const prepare = useMutation({
    mutationFn: async (id: string) => {
      const { url } = await api.post<{ url: string }>(endpoint, { id });
      if (!/^https:\/\/wa\.me\/[1-9]\d{7,14}\?text=/.test(url)) throw new Error('Invalid WhatsApp destination');
      window.location.assign(url);
    },
    retry: false,
    onError: (err) => {
      toast({ variant: 'destructive', title: 'Could not start confirmation', description: getErrorMessage(err) });
      void reviews.refetch();
    },
  });
  if (!enabled || !reviews.data?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>WhatsApp approvals · {tenant.groupName}</CardTitle>
        <p className="text-sm text-muted-foreground">
          Check the amount and destination. Both officers must send their own prefilled message from their registered
          phone within 10 minutes of opening WhatsApp. Keep the code private.
        </p>
      </CardHeader>
      <CardContent className="divide-y">
        {reviews.data.map((row) => (
          <section key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0">
            <div className="min-w-0 space-y-1 text-sm">
              <p className="font-medium">
                <span className="uppercase">{row.environment}</span> · {row.reference} · {row.kind}
              </p>
              <p className="break-words">
                <strong>{formatKES(Number(row.amount))}</strong> to <bdi>{row.destination}</bdi>
                {row.account && (
                  <>
                    {' '}
                    · Reference <bdi>{row.account}</bdi>
                  </>
                )}
              </p>
              <p>
                {row.rail} · {row.command} · Gross {formatKES(Number(row.gross))}
              </p>
              <p className="text-muted-foreground">
                Chairperson {row.confirmed.includes('chairperson') ? 'confirmed' : 'pending'} · Treasurer{' '}
                {row.confirmed.includes('treasurer') ? 'confirmed' : 'pending'}
              </p>
            </div>
            {row.confirmed.includes(row.office) ? (
              <span className="text-sm">Your confirmation was received</span>
            ) : (
              <Button disabled={prepare.isPending} onClick={() => prepare.mutate(row.id)}>
                Review in WhatsApp
              </Button>
            )}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
