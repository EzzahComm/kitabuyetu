'use client';

import Link from 'next/link';
import { useHasPermission } from '@/lib/auth/use-permission';
import { PageHeader } from '@/components/shared/page-header';
import { PlanPurchase, useCurrentPlanSummary } from '@/components/billing/plan-purchase';

/** The Changi$ha plan: a group needs an active one to create and launch fundraising campaigns. */
export default function ChangishaPlanPage() {
  const canManageBilling = useHasPermission('billing.manage');
  return (
    <div className="space-y-6">
      <PageHeader title="Changi$ha plan" description={useCurrentPlanSummary('changisha')} />
      {canManageBilling && (
        <Link className="text-sm underline" href="/billing#billing-documents">
          View billing documents
        </Link>
      )}
      <PlanPurchase product="changisha" />
    </div>
  );
}
