export const dynamic = 'force-dynamic';
import { opportunityTiming } from '@/lib/opportunity-schedule';
import Link from 'next/link';
import { Info } from 'lucide-react';
import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageShell } from '@/components/marketing/page-shell';
import { OpportunityApplicationForm } from '@/components/ecosystem/opportunity-application-form';
import { withAdminDb } from '@/lib/db';
import { getPublishedListing, getPartnerById } from '@/lib/services/ecosystem.service';
import { marketingMetadata } from '@/components/marketing/page-metadata';

interface OpportunityDetailPageProps {
  params: Promise<{ id: string }>;
}

const TYPE_LABELS: Record<string, string> = {
  programme: 'Programme',
  grant: 'Grant',
  loan: 'Loan',
  insurance: 'Insurance',
  training: 'Training',
  service: 'Service',
};

async function getPublishedOpportunity(id: string) {
  const opportunity = await withAdminDb((db) => getPublishedListing(db, id));
  return opportunity && opportunity.status === 'published' ? opportunity : null;
}

export async function generateMetadata({ params }: OpportunityDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const opportunity = await getPublishedOpportunity(id);

  if (!opportunity) return { title: 'Opportunity not found' };

  return marketingMetadata({
    path: `/ecosystem/marketplace/${id}`,
    title: `${opportunity.title} — Marketplace`,
    description: opportunity.description,
  });
}

async function OpportunityDetailPage({ params }: OpportunityDetailPageProps) {
  const { id } = await params;
  const opportunity = await getPublishedOpportunity(id);

  if (!opportunity) notFound();

  const partner = await getPartnerById(opportunity.partner_id);

  const timing = opportunityTiming(opportunity.schedule);
  const amountDisplay =
    opportunity.amount_min && opportunity.amount_max
      ? `${opportunity.currency} ${opportunity.amount_min.toLocaleString()} – ${opportunity.amount_max.toLocaleString()}`
      : opportunity.amount_min
        ? `From ${opportunity.currency} ${opportunity.amount_min.toLocaleString()}`
        : 'Variable amount';

  return (
    <PageShell
      title={opportunity.title}
      description={`${TYPE_LABELS[opportunity.opportunity_type] || opportunity.opportunity_type}${partner ? ` · ${timing.informational ? 'Source' : 'Offered by'} ${partner.name}` : ''}`}
    >
      <div className="not-prose grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <div className="prose prose-sm max-w-none text-finanza-text">
            <p className="font-semibold">
              {[timing.phase, timing.dates, opportunity.schedule?.location].filter(Boolean).join(' · ')}
            </p>
            <p>{opportunity.description}</p>
            {!timing.informational && opportunity.schedule?.eligibility && (
              <>
                <h2>Who can apply</h2>
                <p>{opportunity.schedule.eligibility}</p>
              </>
            )}
          </div>

          {opportunity.terms_summary && (
            <div>
              <h2 className="font-display text-xl font-semibold text-finanza-dark">Terms</h2>
              <p className="mt-2 text-sm text-finanza-text">{opportunity.terms_summary}</p>
            </div>
          )}

          {partner && (
            <div className="rounded-lg border border-brand-100 p-6">
              <h2 className="font-display text-xl font-semibold text-finanza-dark">
                {timing.informational ? 'Source' : 'About'} {partner.name}
              </h2>
              {partner.description && <p className="mt-2 text-sm text-finanza-text">{partner.description}</p>}
              {partner.website_url && (
                <a
                  href={partner.website_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline"
                >
                  Visit website →
                </a>
              )}
            </div>
          )}
        </div>

        <div className="lg:col-span-1">
          <div className="sticky top-4 space-y-4 rounded-lg border border-brand-100 p-6">
            {!timing.informational && (
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-finanza-text">Amount</p>
                <p className="mt-1 text-lg font-semibold text-finanza-dark">{amountDisplay}</p>
              </div>
            )}

            <p className="flex items-center gap-2 font-semibold text-brand-700">
              {timing.informational && <Info aria-hidden="true" className="size-4 shrink-0" />}
              {timing.applications}
            </p>
            {timing.informational && opportunity.application_url ? (
              <a
                href={opportunity.application_url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-brand-700 underline"
              >
                Read the official notice
              </a>
            ) : !timing.canApply ? (
              <Link href="/ecosystem/marketplace">Browse opportunities</Link>
            ) : opportunity.application_url ? (
              <a
                href={opportunity.application_url}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full rounded-md bg-brand-700 px-5 py-2.5 text-center text-sm font-semibold text-white transition-colors hover:bg-brand-800"
              >
                Apply on partner site
              </a>
            ) : (
              <div>
                <p className="mb-3 text-sm text-finanza-text">Applying requires a group official to be logged in.</p>
                <OpportunityApplicationForm opportunityId={opportunity.id} />
              </div>
            )}
          </div>
        </div>
      </div>
    </PageShell>
  );
}

export default OpportunityDetailPage;
