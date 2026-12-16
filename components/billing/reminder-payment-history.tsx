'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { isTenantUser, useAuth } from '@/lib/auth/context';
import { useHasPermission } from '@/lib/auth/use-permission';
import { formatDate, formatKES } from '@/lib/utils';
import { PLAN_COPY, type PlanType } from '@/types/enums';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface PaymentPage {
  payments: {
    id: string;
    amount: string;
    planType: PlanType | null;
    paidAt: string;
    receiptNumber: string | null;
  }[];
  hasMore: boolean;
}

export function ReminderPaymentHistory() {
  const { user } = useAuth();
  const canView = useHasPermission('billing.manage');
  if (!isTenantUser(user) || !user.groupId || !canView) return null;

  return <PaymentHistory key={`${user.groupId}:${user.id}`} groupId={user.groupId} userId={user.id} />;
}

function PaymentHistory({ groupId, userId }: { groupId: string; userId: string }) {
  const [page, setPage] = useState(0);
  const history = useQuery({
    queryKey: ['billing', 'reminder-payments', groupId, userId, page],
    queryFn: () => api.get<PaymentPage>(`/billing/payments?page=${page}`),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscription payments</CardTitle>
        <CardDescription>Completed payments for your group’s Chama Reminder plan.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {history.isLoading ? (
          <p role="status">Loading subscription payments…</p>
        ) : history.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p>Couldn’t load subscription payments.</p>
            <Button variant="outline" size="sm" onClick={() => history.refetch()}>
              Retry
            </Button>
          </div>
        ) : history.data?.payments.length ? (
          <ul className="divide-y">
            {history.data.payments.map((payment) => {
              const label = PLAN_COPY.chama_reminder.find((plan) => plan.type === payment.planType)?.label;
              return (
                <li key={payment.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-medium">{label ? `Chama Reminder · ${label}` : 'Chama Reminder'}</p>
                    <p className="text-muted-foreground">{formatDate(payment.paidAt)}</p>
                    {payment.receiptNumber && (
                      <p className="text-muted-foreground">M-Pesa receipt {payment.receiptNumber}</p>
                    )}
                  </div>
                  <p className="font-medium">{formatKES(payment.amount)}</p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No completed subscription payments yet.</p>
        )}
        {(page > 0 || history.data?.hasMore) && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <span>Page {page + 1}</span>
            <Button size="sm" variant="outline" disabled={!history.data?.hasMore} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
