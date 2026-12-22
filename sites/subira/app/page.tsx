import { PublishedCopy } from '@/components/published-copy';
import Image from 'next/image';
import { ArrowRight, Mail, MapPin, Phone } from 'lucide-react';
import { HeroCarousel } from '@/components/hero-carousel';
import { btnOutline, btnPrimary, FinanzaHeading, FinanzaSection } from '@/components/finanza';
import { Reveal } from '@/components/reveal';
import { ABOUT, CONTACT, FOCUS_AREAS, FOCUS_LINKS, ROUTES, TEAM, VISITOR_PATHS } from '@/lib/content';

export default function Home() {
  return (
    <main id="main" tabIndex={-1}>
      <PublishedCopy />
      <HeroCarousel />
      <p className="mx-auto max-w-[82rem] px-5 pt-3 text-right text-xs text-finanza-text sm:px-8 lg:px-10">
        Hero images are AI-generated illustrations.
      </p>
      <section id="impact" tabIndex={-1} aria-labelledby="impact-heading" className="scroll-mt-24 border-b border-brand-100">
        <div className="mx-auto flex max-w-[82rem] flex-wrap items-center gap-x-8 gap-y-3 px-5 py-8 sm:px-8 lg:px-10">
          <h2 id="impact-heading" className="font-display text-3xl font-bold text-brand-600">50 girls supported</h2>
          <p className="max-w-xl leading-relaxed">{ABOUT.impact}</p>
          <a href="/#education" className="font-medium text-brand-600 underline underline-offset-4">Our education work</a>
        </div>
      </section>
      <FinanzaSection id="get-involved" labelledBy="paths-heading" className="bg-brand-50">
        <FinanzaHeading id="paths-heading" title="Get involved with Subira" align="center" />
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {VISITOR_PATHS.map(({ title, description, label, href, icon: Icon }) => (
            <article key={title} className="flex flex-col rounded-lg border border-brand-100 bg-white p-6">
              <div className="mb-4 grid size-12 place-items-center rounded-xl bg-brand-50 text-brand-600">
                <Icon aria-hidden="true" strokeWidth={1.75} className="size-7" />
              </div>
              <h3 className="font-display text-2xl font-semibold">{title}</h3>
              <p className="my-4 flex-1 leading-relaxed text-finanza-text">{description}</p>
              <a href={href} className="inline-flex items-center gap-2 font-medium text-brand-600 underline underline-offset-4">
                {label} <ArrowRight aria-hidden="true" className="size-4" />
              </a>
            </article>
          ))}
        </div>
      </FinanzaSection>
      <FinanzaSection id="about" labelledBy="about-heading">
        <FinanzaHeading
          id="about-heading"
          pill="Who We Are"
          title="About Subira International"
          lede={ABOUT.introduction}
        />
        <div id="mission-vision" tabIndex={-1} className="mt-10 grid scroll-mt-28 gap-5 md:grid-cols-3">
          <Reveal className="rounded-lg border border-brand-100 bg-brand-50 p-6">
            <h3 className="font-display text-2xl font-semibold">Mission</h3>
            <p className="mt-3 leading-relaxed text-finanza-text">{ABOUT.mission}</p>
          </Reveal>
          <Reveal className="rounded-lg border border-brand-100 bg-brand-50 p-6">
            <h3 className="font-display text-2xl font-semibold">Vision</h3>
            <p className="mt-3 leading-relaxed text-finanza-text">{ABOUT.vision}</p>
          </Reveal>
          <Reveal className="rounded-lg border border-brand-100 bg-brand-50 p-6">
            <h3 className="font-display text-2xl font-semibold">Values</h3>
            <ul className="mt-3 space-y-2 text-finanza-text">
              {ABOUT.values.map((value) => (
                <li key={value}>{value}</li>
              ))}
            </ul>
          </Reveal>
        </div>
        <div className="mt-10 grid gap-8 md:grid-cols-2">
          <div id="approach" tabIndex={-1} className="scroll-mt-28">
            <h3 className="font-display text-2xl font-semibold">Our Approach</h3>
            <p className="mt-3 leading-relaxed text-finanza-text">{ABOUT.approach}</p>
          </div>
          <div id="careers" tabIndex={-1} className="scroll-mt-28">
            <h3 className="font-display text-2xl font-semibold">Careers</h3>
            <a
              href="/#contact"
              className="mt-3 inline-block font-medium text-brand-600 underline underline-offset-4"
            >
              Enquire about opportunities
            </a>
          </div>
        </div>
      </FinanzaSection>
      <FinanzaSection id="focus-areas" className="bg-brand-50" labelledBy="focus-areas-heading">
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(13rem,1fr)_3fr] lg:gap-12">
          <div className="lg:sticky lg:top-28">
            <FinanzaHeading id="focus-areas-heading" title="Focus Areas" />
            <nav aria-labelledby="focus-areas-heading" className="mt-5">
              <ul className="flex flex-wrap gap-2 lg:flex-col lg:items-start">
                {FOCUS_LINKS.map(({ label, href }) => (
                  <li key={href}>
                    <a
                      href={href}
                      className="inline-flex min-h-11 items-center rounded-md border border-brand-200 bg-white px-3 py-2 text-sm font-medium text-brand-600 hover:border-brand-500 focus-visible:outline-2 focus-visible:outline-brand-500"
                    >
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <p className="mt-5 text-sm text-finanza-text">Focus area images are AI-generated illustrations.</p>
          </div>
          <div className="grid gap-6">
            {FOCUS_AREAS.map(({ id, title, heading, imageAlt, paragraphs, link }) => (
              <article
                key={id}
                id={id}
                aria-labelledby={`${id}-heading`}
                tabIndex={-1}
                className="grid scroll-mt-24 overflow-hidden rounded-lg border border-brand-100 bg-white target:border-brand-400 md:grid-cols-[2fr_3fr]"
              >
                <Image
                  src={`/images/focus-${id}.webp`}
                  width={619}
                  height={410}
                  alt={imageAlt}
                  className="aspect-[3/2] h-auto w-full object-cover md:aspect-auto md:h-full"
                />
                <div className="p-5 sm:p-7">
                  <h3 id={`${id}-heading`} className="font-display text-2xl font-semibold">
                    {title}
                  </h3>
                  <p className="mt-2 font-medium text-brand-600">{heading}</p>
                  {paragraphs.map((paragraph) => (
                    <p key={paragraph} className="mt-3 leading-relaxed text-finanza-text">
                      {paragraph}
                    </p>
                  ))}
                  {link && (
                    <a
                      href={link.href}
                      className="mt-4 inline-flex items-center gap-2 font-medium text-brand-600 underline underline-offset-4"
                    >
                      {link.label} <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      </FinanzaSection>
      <FinanzaSection id="programs" labelledBy="programs-heading">
        <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-12">
          <div>
            <FinanzaHeading id="programs-heading" title="Youth mentorship, wellness and empowerment"
              lede="Subira proposes a 12-month pilot for secondary schools, TVET institutions, colleges and universities." />
            <p className="mt-4 leading-relaxed text-finanza-text">Teachers and trainers would learn to mentor students in practical life skills, personal wellbeing and finding support. Schools, technical partners and sponsors can contact the team to discuss participation. Timing depends on consultation, safeguarding readiness and funding.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={ROUTES.pilot} className={btnPrimary}>Discuss the pilot</a>
              <a href={ROUTES.youthMentorship} className={btnOutline}>Read the pilot proposal</a>
            </div>
          </div>
          <figure className="lg:order-first">
            <Image
              src="/images/mentorship-discussion.webp"
              width={900}
              height={600}
              alt="A mentor listens as a student speaks during a small group discussion."
              className="h-auto w-full rounded-xl"
            />
            <figcaption className="mt-2 text-sm text-finanza-text">AI-generated illustration of a mentorship discussion.</figcaption>
          </figure>
        </div>
      </FinanzaSection>
      <FinanzaSection id="team" labelledBy="team-heading">
        <FinanzaHeading id="team-heading" title="Our Team" align="center" />
        <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {TEAM.map(({ role, name, icon: Icon }) => (
            <Reveal key={role} as="li" className="flex items-center gap-4 rounded-lg p-5 border border-brand-100 bg-white">
              <div className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-50">
                <Icon aria-hidden="true" strokeWidth={1.75} className="size-6 text-brand-600" />
              </div>
              <div>
                <h3 className="font-display text-xl font-semibold">{name ?? role}</h3>
                {name && <p className="mt-1 text-finanza-text">{role}</p>}
              </div>
            </Reveal>
          ))}
        </ul>
      </FinanzaSection>
      <FinanzaSection id="media-gallery" labelledBy="media-heading" className="bg-brand-50">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <FinanzaHeading id="media-heading" title="Media enquiries" lede="Contact the Bungoma team for programme photographs, interviews or permission to use Subira materials." />
          <a href={ROUTES.media} className={btnOutline}>Make a media enquiry</a>
        </div>
      </FinanzaSection>
      <FinanzaSection id="contact" labelledBy="contact-heading">
        <div className="grid items-start gap-8 md:grid-cols-2">
          <FinanzaHeading
            id="contact-heading"
            title="Contact Subira International"
            lede="Get in touch about our programmes, partnerships or ways to support our work."
          />
          <address className="space-y-4 rounded-lg border border-brand-100 bg-brand-50 p-6 not-italic">
            <p className="flex items-start gap-3">
              <MapPin aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-600" />
              {CONTACT.location}
            </p>
            <ul className="space-y-2">
              {CONTACT.phones.map((phone) => (
                <li key={phone} className="flex items-start gap-3">
                  <Phone aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-600" />
                  <a href={`tel:${phone.replace(/\s/g, '')}`} className="text-brand-600 underline underline-offset-4">
                    {phone}
                  </a>
                </li>
              ))}
              {CONTACT.emails.map((email) => (
                <li key={email} className="flex items-start gap-3">
                  <Mail aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-600" />
                  <a href={`mailto:${email}`} className="min-w-0 break-all text-brand-600 underline underline-offset-4">
                    {email}
                  </a>
                </li>
              ))}
            </ul>
          </address>
        </div>
      </FinanzaSection>
      <FinanzaSection id="faq" labelledBy="faq-heading" className="bg-brand-50">
        <div className="mx-auto max-w-3xl">
          <FinanzaHeading id="faq-heading" title="Frequently asked questions" />
          <div className="mt-6 divide-y divide-brand-200">
            <details className="py-4">
              <summary className="cursor-pointer py-2 font-semibold">How can my school take part in the mentorship pilot?</summary>
              <p className="pb-2 leading-relaxed">The pilot is at the proposal stage. <a href={ROUTES.pilot} className="text-brand-600 underline">Email the programme team</a> with your institution’s name, location and how you would like to participate.</p>
            </details>
            <details className="py-4">
              <summary className="cursor-pointer py-2 font-semibold">How do I support a particular project?</summary>
              <p className="pb-2 leading-relaxed"><a href={ROUTES.donate} className="text-brand-600 underline">Send a donation enquiry</a> and name the area you want to support. The Executive Director can advise on the next steps.</p>
            </details>
          </div>
        </div>
      </FinanzaSection>
      <FinanzaSection id="donate" labelledBy="donate-heading" className="bg-finanza-dark text-white">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div>
            <h2 id="donate-heading" className="font-display text-3xl font-bold sm:text-4xl">Support a community project</h2>
            <p className="mt-3 text-brand-100">Tell Subira which area you care about. Donation enquiries go to the organisation’s public inbox.</p>
          </div>
          <a href={ROUTES.donate} className={btnPrimary}>Enquire about donating</a>
        </div>
      </FinanzaSection>
    </main>
  );
}
