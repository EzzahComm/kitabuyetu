import Link from 'next/link';
import Image from 'next/image';
import { PageShell } from '@/components/marketing/page-shell';
import { Container } from '@/components/marketing/primitives';
import { btnPrimary } from '@/components/marketing/finanza';
import { marketingMetadata } from '@/components/marketing/page-metadata';
import { ROUTES } from '@/components/marketing/routes';
import { getFundingWatch, getStoreProducts, getCommunityEvents, urlForImage } from '@/lib/cms/sanity';
import { eventClock, eventGroups, productPrice } from '@/lib/cms/community';
import { noticeDate, noticeDeadline } from '@/lib/opportunity-review';
import { publicNotices } from '@/lib/services/opportunity-review';
import { opportunityTiming } from '@/lib/opportunity-schedule';
import { RegistrationStatus } from '@/components/marketing/community-events';
import { Info } from 'lucide-react';
import { listOpportunityCards } from '@/lib/services/ecosystem.service';
import { campaignsService } from '@/lib/services/campaigns.service';

const description = 'Find funding, book event tickets, explore products and discover jobs for your community.';
export const metadata = marketingMetadata({ path: ROUTES.opportunities, title: 'Opportunities hub', description });
interface Card {
  title: string;
  href: string;
  group: string;
  summary: string;
  category?: string;
  location?: string;
  issuer?: string;
  featured?: boolean;
  image?: string | null;
  date?: string;
  price?: React.ReactNode;
  informational?: boolean;
  verified?: string;
}
async function offers(): Promise<Card[]> {
  const data = await listOpportunityCards();
  return data.map((o) => {
    const timing = opportunityTiming(o.schedule);
    return {
      title: o.title,
      href: ROUTES.ecosystemMarketplace + '/' + o.id,
      group: o.opportunity_type === 'grant' ? 'Grants' : 'Marketplace',
      category: o.opportunity_type === 'grant' ? undefined : o.opportunity_type,
      issuer: (timing.informational ? 'Source · ' : 'Offered by ') + o.partner_name,
      informational: timing.informational,
      location: o.schedule?.location,
      date: timing.summary,
      summary: o.description,
      featured: o.featured,
    };
  });
}
async function programs(): Promise<Card[]> {
  return (await campaignsService.listActiveCampaigns()).map((c) => ({
    title: c.title,
    href: '/fundraise/' + c.slug,
    group: 'Programmes',
    summary: 'View the fundraising campaign and its progress.',
  }));
}
export default async function Hub({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const value = (key: string) => (typeof params[key] === 'string' ? params[key].trim() : '');
  const [events, products, grants, market, programmes, watch] = await Promise.all([
    getCommunityEvents(),
    getStoreProducts(),
    publicNotices('grant').catch(() => null),
    offers().catch(() => null),
    programs().catch(() => null),
    getFundingWatch(),
  ]);
  const now = eventClock();
  const cards: Card[] = [
    ...eventGroups(events ?? [], now).current.map((e) => ({
      title: e.title,
      summary: e.summary,
      href: '/events/' + e.slug,
      group: 'Events & tickets',
      category: e.kind,
      location: e.venue,
      issuer: e.organiser,
      featured: Boolean(e.featured),
      image: urlForImage(e.banner ?? null),
      date: noticeDate(new Date(e.startsAt)),
      price: <RegistrationStatus event={e} now={now} />,
    })),
    ...watch.map((w) => ({
      title: w.title,
      summary: w.excerpt,
      href: '/resources/' + w.slug,
      group: 'Funding watch',
      informational: true,
      date: 'Check the official source for application dates.',
    })),
    ...(products ?? []).map((p) => ({
      title: p.title,
      summary: p.description,
      href: '/store/' + p.slug,
      group: 'Products',
      category: p.category,
      image: urlForImage(p.photo),
      price: productPrice(p),
    })),
    ...(grants ?? []).map((g) => ({
      title: g.title,
      summary: g.summary,
      href: '/opportunities/grant/' + g.id,
      group: 'Grants',
      location: g.location,
      issuer: 'External grant · ' + g.issuer,
      date: 'Closes ' + noticeDeadline(g),
      verified: 'Reviewed ' + noticeDate(g.reviewed_at),
    })),
    ...(market ?? []),
    ...(programmes ?? []),
  ];
  cards.sort((a, b) => Number(!!b.featured) - Number(!!a.featured));
  const groups = ['Events & tickets', 'Products', 'Grants', 'Funding watch', 'Marketplace', 'Programmes'];
  const locations = [...new Set(cards.map((c) => c.location).filter(Boolean))].sort();
  const matches = cards.filter(
    (c) =>
      (!value('type') || c.group === value('type')) &&
      (!value('location') || c.location === value('location')) &&
      [c.title, c.summary, c.issuer, c.category, c.location].join(' ').toLowerCase().includes(value('q').toLowerCase()),
  );
  const incomplete = !events || !products || !grants || !market || !programmes;
  const field = 'w-full rounded-lg border border-brand-100 bg-white px-4 py-3';
  return (
    <PageShell title="Opportunities hub" description={description} layout="sections">
      <Container className="space-y-8 py-12">
        <nav
          className="flex flex-wrap items-center gap-5 font-medium text-brand-700"
          aria-label="Explore opportunities"
        >
          <Link href={ROUTES.jobs} className={btnPrimary}>
            Jobs & internships →
          </Link>
          {groups.map((g) => (
            <Link key={g} href={'?type=' + encodeURIComponent(g)} className="hover:underline">
              {g}
            </Link>
          ))}
        </nav>
        <form
          action={ROUTES.opportunities}
          className="grid items-end gap-4 rounded-2xl bg-brand-50 p-5 md:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <label>
            Search
            <input
              name="q"
              type="search"
              placeholder="Keyword, category or organiser"
              defaultValue={value('q')}
              className={field}
            />
          </label>
          <label>
            Type
            <select name="type" defaultValue={value('type')} className={field}>
              <option value="">All types</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
          <label>
            Location
            <select name="location" defaultValue={value('location')} className={field}>
              <option value="">All locations</option>
              {locations.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <button className={btnPrimary}>Search</button>
        </form>
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl font-semibold">
            {matches.length} {matches.length === 1 ? 'listing' : 'listings'}
          </h2>
          <Link href={ROUTES.opportunities} className="text-brand-700 underline">
            Clear filters
          </Link>
        </div>
        {incomplete && <p>Some listings are temporarily unavailable.</p>}
        {!matches.length && !incomplete && (
          <p>No listings match this search. Try another category or check back later.</p>
        )}
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {matches.map((c) => (
            <Link
              href={c.href}
              key={c.href}
              className="group flex flex-col overflow-hidden rounded-2xl border border-brand-100 transition hover:border-brand-500 hover:shadow-lg"
            >
              {c.image && (
                <Image src={c.image} alt="" width={640} height={360} className="aspect-video w-full object-cover" />
              )}
              <div className="flex flex-1 flex-col gap-3 p-6 text-finanza-text">
                <p className="text-sm font-semibold text-brand-700">
                  {c.featured ? '★ Featured · ' : ''}
                  {[c.group, c.category].filter(Boolean).join(' · ')}
                </p>
                <h3 className="font-display text-xl font-semibold text-finanza-dark">{c.title}</h3>
                <p>{[c.issuer, c.location].filter(Boolean).join(' · ')}</p>
                <p className="line-clamp-3">{c.summary}</p>
                <p className="flex items-center gap-2 text-sm font-semibold text-brand-700">
                  {c.informational && <Info aria-hidden className="size-4 shrink-0" />}
                  {[c.date, c.verified].filter(Boolean).join(' · ')}
                </p>
                <div className="mt-auto flex justify-between font-medium text-brand-700">
                  {c.price}
                  <span className="ml-auto group-hover:underline">View details →</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </Container>
    </PageShell>
  );
}
