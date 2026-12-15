import { opportunityTiming } from '@/lib/opportunity-schedule';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { FeaturedOpportunity } from '@/lib/services/ecosystem.service';
import { FinanzaSection, btnOutline } from '../finanza';
import { ROUTES } from '../routes';

export function OpportunityCards({ offers }: { offers: FeaturedOpportunity[] | null }) {
  return (
    <FinanzaSection id="opportunities" labelledBy="opportunities-heading" className="bg-brand-50/60 py-10 lg:py-12">
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div>
          <h2 id="opportunities-heading" className="font-display text-3xl font-bold text-finanza-dark">
            {offers?.length ? 'Featured opportunities' : 'Partner opportunities'}
          </h2>
          {!offers?.length && (
            <p className="mt-2 text-finanza-text">
              {offers === null
                ? 'We couldn’t load featured opportunities.'
                : 'Check the Marketplace for grants, programmes and training.'}
            </p>
          )}
        </div>
        <Link href={ROUTES.ecosystemMarketplace} className={btnOutline}>
          All opportunities <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </div>
      {!!offers?.length && (
        <ul className="mt-6 grid gap-5 md:grid-cols-3">
          {offers.map((offer) => (
            <li key={offer.id}>
              <Link
                className="group flex h-full flex-col gap-2 rounded-lg border border-brand-100 bg-white p-6 hover:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500"
                href={`${ROUTES.ecosystemMarketplace}/${offer.id}`}
              >
                <span className="text-sm font-semibold capitalize text-brand-700">{offer.opportunity_type}</span>
                <h3 className="font-display text-xl font-semibold wrap-anywhere text-finanza-dark">{offer.title}</h3>
                {offer.schedule && (
                  <span className="text-sm">
                    {[opportunityTiming(offer.schedule).phase, opportunityTiming(offer.schedule).applications]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                <span className="mt-auto flex items-center justify-between gap-3 text-sm wrap-anywhere text-finanza-text">
                  {offer.partner_name}
                  <ArrowRight aria-hidden className="h-5 w-5 shrink-0 text-brand-600" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </FinanzaSection>
  );
}

export async function FeaturedOpportunities() {
  let offers: FeaturedOpportunity[] | null;
  try {
    const { listFeaturedOpportunities } = await import('@/lib/services/ecosystem.service');
    offers = await listFeaturedOpportunities();
  } catch {
    // Preview builds may lack a DB. Keep the rest of the page available.
    offers = null;
  }
  return <OpportunityCards offers={offers} />;
}
