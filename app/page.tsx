import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { EventsSection } from '@/components/marketing/community-events';
import { FeaturedOpportunities } from '@/components/marketing/sections/opportunities';
import { ORGANIZATION_PLAN_MONTHLY_FEES } from '@/types/enums';
import { ENTERPRISE_SETUP_SERVICES } from '@/lib/billing/enterprise-setup-services';

import { SiteHeader } from '@/components/marketing/site-header';
import { SiteFooter } from '@/components/marketing/site-footer';
import { displayFont } from '@/components/marketing/display-font';
import { JsonLd } from '@/components/marketing/json-ld';
import { HOME_DESCRIPTION, HOME_TITLE, SITE_URL } from '@/components/marketing/page-metadata';
import { CONTACT, ROUTES, SECTION_IDS } from '@/components/marketing/routes';
import { HeroCarousel } from '@/components/marketing/hero-carousel';
import { Container } from '@/components/marketing/primitives';
import { Reveal } from '@/components/marketing/reveal';
import { PHOTOS } from '@/components/marketing/photos';
import { FinanzaHeading, FinanzaSection, btnOutline, btnPrimary } from '@/components/marketing/finanza';
import { CommunitiesSection, CustomerPathsSection } from '@/components/marketing/sections/audience';
import { CallbackSection, CtaBand } from '@/components/marketing/sections/cta';
import { LatestPostsSection, LiveCampaignsSection } from '@/components/marketing/sections/live-content';
import { ProductTabsSection } from '@/components/marketing/sections/products';
import { TestimonialsSection } from '@/components/marketing/sections/testimonials';
import { FaqSection, TrustSection } from '@/components/marketing/sections/trust';

import ezzahcommLogo from '../public/img/partners/ezzahcomm.jpg';
import ezzahcommIntelligentSystemsLogo from '../public/img/partners/ezzahcomm-intelligent-systems.png';
import nexusLogo from '../public/img/partners/nexus-by-ezzahcomm.png';
import subiraLogo from '../public/img/partners/subira-international.png';

// No page-level openGraph/twitter: they would replace the og:image app/opengraph-image.tsx attaches here.
// Social title/description for `/` come from the root layout; every other indexable page sets its own.
export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/` },
};

/** Re-render at most every 5 minutes so live campaigns and new blog posts appear without a deploy. */
export const revalidate = 300;

const ORGANIZATION_ID = `${SITE_URL}/#organization`;

const SITE_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: 'Kitabu Yetu',
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/icons/icon-512.png`,
      contactPoint: CONTACT.phones.map((telephone) => ({
        '@type': 'ContactPoint',
        contactType: 'customer service',
        telephone,
        email: CONTACT.email,
      })),
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: 'Kitabu Yetu',
      url: `${SITE_URL}/`,
      publisher: { '@id': ORGANIZATION_ID },
    },
  ],
};

const PARTNER_LOGOS = [
  { id: 'ezzahcomm', name: 'EzzahComm', image: ezzahcommLogo },
  {
    id: 'ezzahcomm-intelligent-systems',
    name: 'EzzahComm Intelligent Systems',
    image: ezzahcommIntelligentSystemsLogo,
  },
  { id: 'nexus', name: 'NEXUS by EzzahComm', image: nexusLogo },
  { id: 'subira', name: 'Subira International', image: subiraLogo },
] as const;

const website = ENTERPRISE_SETUP_SERVICES.find((service) => service.name === 'Website development');

export default function Home() {
  return (
    <div className={`${displayFont.variable} bg-white`}>
      <SiteHeader />

      <main id="main">
        <HeroCarousel />

        <EventsSection home />
        <FeaturedOpportunities />

        <div id={SECTION_IDS.solution}>
          <ProductTabsSection id={SECTION_IDS.showcase} />
        </div>

        <FinanzaSection id={SECTION_IDS.ecosystem} labelledBy="enterprise-heading" className="bg-brand-50/60">
          <div className="grid items-center gap-8 lg:grid-cols-2">
            <Reveal>
              <Image
                src={PHOTOS.vslaRecords.src}
                alt={PHOTOS.vslaRecords.alt}
                className="aspect-4/3 w-full rounded-lg object-cover"
                sizes="(max-width: 1023px) 100vw, 50vw"
                placeholder="blur"
              />
            </Reveal>
            <div>
              <FinanzaHeading id="enterprise-heading" pill="Enterprise" title="Manage programmes across groups" />
              <p className="mt-4 text-finanza-text">Coordinate field teams, track enrolment and report on progress.</p>
              <p className="mt-3 font-semibold text-finanza-dark">
                Plans from KES {ORGANIZATION_PLAN_MONTHLY_FEES.starter.toLocaleString('en-KE')} per month
              </p>
              <h3 className="mt-6 font-display text-xl font-semibold text-finanza-dark">Need a website?</h3>
              <p className="mt-2 text-finanza-text">Connect your existing site or request a new one.</p>
              {website && (
                <p className="mt-1 text-finanza-text">Up to five pages · {website.price}. Hosting is separate.</p>
              )}
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href={ROUTES.enterprise} className={btnPrimary}>
                  Explore Enterprise
                </Link>
                <Link href={`${ROUTES.enterprise}#enterprise-services`} className={btnOutline}>
                  Website services
                </Link>
              </div>
            </div>
          </div>
        </FinanzaSection>

        <LiveCampaignsSection id={SECTION_IDS.campaigns} />

        <CustomerPathsSection id={SECTION_IDS.paths} />
        <CommunitiesSection id={SECTION_IDS.communities} />

        <div id={SECTION_IDS.howItWorks} className="scroll-mt-28">
          <div id={SECTION_IDS.payments} className="flex flex-wrap justify-center gap-3 px-5 pb-10">
            <Link href="/how-it-works" className={btnOutline}>
              How it works
            </Link>
            <Link href={ROUTES.ecosystem} className={btnOutline}>
              Explore the ecosystem
            </Link>
          </div>
        </div>

        <TrustSection id={SECTION_IDS.trust} />
        {/* Partners */}
        <section aria-labelledby="partners-heading" className="border-b border-brand-100 py-10">
          <Container className="flex flex-col items-center gap-6">
            <h2 id="partners-heading" className="text-center font-display text-xl font-semibold text-finanza-dark">
              Our Partners
            </h2>
            <ul className="flex flex-wrap items-center justify-center gap-5">
              {PARTNER_LOGOS.map((partner) => (
                <li
                  key={partner.id}
                  className="flex h-16 items-center justify-center rounded-lg border border-brand-100 bg-white px-6 py-3"
                >
                  <Image src={partner.image} alt={partner.name} className="h-10 w-auto object-contain" sizes="200px" />
                </li>
              ))}
            </ul>
          </Container>
        </section>

        <CallbackSection />

        <TestimonialsSection />

        <LatestPostsSection id={SECTION_IDS.blog} />

        <FaqSection id={SECTION_IDS.faq} />

        <CtaBand id={SECTION_IDS.pricing} />
      </main>

      <SiteFooter />
      <JsonLd data={SITE_JSON_LD} />
    </div>
  );
}
