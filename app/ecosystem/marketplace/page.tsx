export const dynamic = 'force-dynamic';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Banknote, GraduationCap, HandCoins, Handshake, Info, ShieldCheck, Store } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PageShell } from '@/components/marketing/page-shell';
import { FinanzaHeading, FinanzaSection, IconBadge, btnPrimary } from '@/components/marketing/finanza';
import { opportunityTiming, nairobiDay } from '@/lib/opportunity-schedule';
import { getRelatedPosts } from '@/lib/cms/sanity';
import { ROUTES } from '@/components/marketing/routes';
import { withAdminDb } from '@/lib/db';
import {
  listPublishedOpportunities,
  toPublicOpportunity,
  type Opportunity,
  type PublicOpportunity,
} from '@/lib/services/ecosystem.service';
import { marketingMetadata } from '@/components/marketing/page-metadata';

export const metadata: Metadata = marketingMetadata({
  path: '/ecosystem/marketplace',
  title: 'Opportunities for groups',
  description: 'Explore partner programmes, grants and training for community groups.',
});

const OFFER_TYPES: { type: Opportunity['opportunity_type']; label: string; icon: LucideIcon }[] = [
  { type: 'programme', label: 'Programme', icon: GraduationCap },
  { type: 'grant', label: 'Grant', icon: HandCoins },
  { type: 'training', label: 'Training', icon: GraduationCap },
  { type: 'loan', label: 'Loan', icon: Banknote },
  { type: 'insurance', label: 'Insurance', icon: ShieldCheck },
  { type: 'service', label: 'Service', icon: Store },
];

function amountLabel(o: PublicOpportunity): string | null {
  if (o.amount_min && o.amount_max) {
    return `${o.currency} ${o.amount_min.toLocaleString()} – ${o.amount_max.toLocaleString()}`;
  }
  if (o.amount_min) return `From ${o.currency} ${o.amount_min.toLocaleString()}`;
  return null;
}

async function MarketplacePage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const filter = show && ['Applications open', 'Upcoming', 'Ongoing', 'Grants'].includes(show) ? show : 'All';
  const fundingWatch = filter === 'All' ? getRelatedPosts(['d-prize-2027-funding-watch']).catch(() => []) : [];
  const today = nairobiDay();
  let failed = false;
  let opportunities: Opportunity[] = [];
  try {
    opportunities = await withAdminDb((db) => listPublishedOpportunities(db));
  } catch {
    failed = true;
  }
  // Anonymous, public page — strip internal-only fields (eligibility_rules)
  // before they're ever in scope here, in case a future edit passes one of
  // these into a client component or otherwise serializes it whole.
  const published: PublicOpportunity[] = opportunities.map(toPublicOpportunity).filter((o) => {
    const t = opportunityTiming(o.schedule, today);
    if (filter === 'Grants') return o.opportunity_type === 'grant';
    if (filter === 'Applications open') return t.canApply;
    return filter === 'All' || filter === t.phase;
  });

  const notices = await fundingWatch;
  return (
    <PageShell
      title="Opportunities"
      description="Find grants, programmes and training for your group."
      crumbs={[{ label: 'Ecosystem', href: ROUTES.ecosystem }]}
      layout="sections"
    >
      <FinanzaSection labelledBy="offers-heading" className="pt-4 lg:pt-8">
        <FinanzaHeading id="offers-heading" pill="Partner listings" title="Explore opportunities" className="mb-4" />
        <nav aria-label="Filter opportunities" className="mb-6 flex flex-wrap gap-2">
          {['All', 'Applications open', 'Upcoming', 'Ongoing', 'Grants'].map((label) => (
            <Link
              key={label}
              aria-current={filter === label ? 'page' : undefined}
              className="rounded-full border border-brand-100 px-4 py-2 text-sm aria-[current=page]:bg-brand-700 aria-[current=page]:text-white"
              href={
                label === 'All'
                  ? ROUTES.ecosystemMarketplace
                  : ROUTES.ecosystemMarketplace + '?show=' + encodeURIComponent(label)
              }
            >
              {label}
            </Link>
          ))}
        </nav>
        {!published.length ? (
          <p className="py-6 text-finanza-text">
            {failed
              ? 'Listings are temporarily unavailable. Please try again later.'
              : filter === 'All'
                ? 'There are currently no partner listings.'
                : 'No matching opportunities.'}
          </p>
        ) : (
          <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {published.map((o) => {
              const offerType = OFFER_TYPES.find((t) => t.type === o.opportunity_type);
              const amount = amountLabel(o);
              const timing = opportunityTiming(o.schedule, today);
              return (
                <li key={o.id}>
                  <Link
                    href={`/ecosystem/marketplace/${o.id}`}
                    className="group flex h-full flex-col rounded-lg border border-brand-100 bg-white p-6 transition-colors duration-300 hover:border-brand-500 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    <div className="mb-4 flex items-center justify-between gap-3">
                      {offerType && <IconBadge icon={offerType.icon} />}
                      <span className="rounded-full bg-brand-50 px-3 py-1 text-sm font-medium text-brand-500">
                        {offerType?.label ?? o.opportunity_type}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-semibold leading-snug text-finanza-dark">{o.title}</h3>
                    <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-brand-700">
                      {timing.informational && <Info aria-hidden="true" className="size-4 shrink-0" />}
                      {timing.summary}
                    </p>
                    <p className="text-sm">{[timing.dates, o.schedule?.location].filter(Boolean).join(' · ')}</p>
                    {o.category && <p className="mt-1 text-sm text-finanza-text">{o.category}</p>}
                    <p className="mt-3 line-clamp-3 leading-relaxed text-finanza-text">{o.description}</p>
                    <div className="mt-auto pt-5">
                      {amount && <p className="font-semibold text-finanza-dark">{amount}</p>}
                      {o.terms_summary && <p className="mt-1 text-sm text-finanza-text">{o.terms_summary}</p>}
                      <span className="mt-4 inline-flex items-center gap-1.5 font-medium text-brand-500">
                        View details
                        <ArrowRight
                          aria-hidden="true"
                          className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                        />
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </FinanzaSection>

      {notices.length > 0 && (
        <FinanzaSection labelledBy="funding-watch-heading">
          <FinanzaHeading id="funding-watch-heading" title="Funding watch" className="mb-4" />
          <ul className="grid gap-4">
            {notices.map((notice) => (
              <li key={notice.slug} className="rounded-lg border border-brand-100 bg-white p-5">
                <h3 className="font-display text-lg font-semibold text-finanza-dark">
                  <Link className="hover:underline" href={`/resources/${notice.slug}`}>
                    {notice.title}
                  </Link>
                </h3>
                <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-brand-700">
                  <Info aria-hidden className="size-4 shrink-0" />
                  Check the official source for application dates.
                </p>
                <p className="mt-2 text-sm text-finanza-text">{notice.excerpt}</p>
              </li>
            ))}
          </ul>
        </FinanzaSection>
      )}

      <FinanzaSection labelledBy="partners-heading">
        <div className="flex flex-col items-start gap-8 rounded-lg border border-brand-100 p-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex gap-5">
            <IconBadge icon={Handshake} />
            <div>
              <h2 id="partners-heading" className="font-display text-2xl font-semibold text-finanza-dark">
                List an opportunity
              </h2>
              <p className="mt-2 max-w-2xl text-finanza-text">Our team reviews partner listings before publication.</p>
            </div>
          </div>
          <Link href={ROUTES.contact} className={btnPrimary}>
            Become a partner
          </Link>
        </div>
      </FinanzaSection>
    </PageShell>
  );
}

export default MarketplacePage;
