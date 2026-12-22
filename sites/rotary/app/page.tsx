'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { BookOpen, HandHeart, Handshake, ArrowRight, MapPin } from 'lucide-react';
import { HeroCarousel } from '@/components/hero-carousel';
import { btnOutline, btnPrimary, FinanzaHeading, FinanzaSection } from '@/components/finanza';
import { Reveal } from '@/components/reveal';
import { ROUTES } from '@/lib/content';
import defaults from '@/lib/defaults.json';

const causes = [
  ['Peace and health', 'Promote peace, prevent disease and support the health of mothers and children.'],
  ['Learning and livelihoods', 'Support basic education and literacy, and help local economies grow.'],
  ['Water and the environment', 'Improve access to clean water, sanitation and hygiene, and protect the environment.'],
];

export default function Home() {
  const [copy, setCopy] = useState({ ...defaults, notice: '' });
  useEffect(() => {
    const controller = new AbortController();
    fetch('https://www.kitabuyetu.co.ke/website-content/rotary', { credentials: 'omit', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        const next = { ...defaults, notice: '' };
        for (const key of Object.keys(next) as (keyof typeof next)[]) {
          if (typeof data[key] === 'string' && data[key].trim()) next[key] = data[key];
        }
        if (['#ffc649', '#8fe5cd', '#ffa994', '#c9bbff'].includes(data.accent))
          document.documentElement.style.setProperty('--club-accent', data.accent);
        setCopy(next);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return (
    <main id="main" tabIndex={-1}>
      <HeroCarousel headline={copy.headline} intro={copy.intro} />
      <p className="mx-auto max-w-[82rem] px-5 pt-3 text-right text-xs text-finanza-text sm:px-8 lg:px-10">
        Images are AI-generated illustrations.
      </p>
      {copy.notice && (
        <aside className="mt-4 bg-[var(--club-accent)] px-6 py-4 text-center font-semibold text-finanza-dark">
          {copy.notice}
        </aside>
      )}
      <section id="about" className="scroll-mt-24 border-b border-brand-100">
        <div className="mx-auto flex max-w-[82rem] flex-wrap items-center gap-x-10 gap-y-3 px-5 py-8 sm:px-8 lg:px-10">
          <h2 className="font-display text-3xl font-bold text-brand-600">Service Above Self</h2>
          <p className="max-w-xl leading-relaxed">
            Our club connects people in Bungoma with Rotary’s worldwide community of volunteers. Guests are welcome to
            explore service and fellowship with us.
          </p>
          <a href="#join" className="font-medium text-brand-600 underline underline-offset-4">
            Meet the club
          </a>
        </div>
      </section>
      <FinanzaSection id="service" labelledBy="services-heading" className="bg-brand-50">
        <FinanzaHeading id="services-heading" title={copy.service} align="center" />
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {[BookOpen, HandHeart, Handshake].map((Icon, i) => (
            <article key={i} className="flex flex-col rounded-lg border border-brand-100 bg-white p-6">
              <div className="mb-4 grid size-12 place-items-center rounded-xl bg-brand-50 text-brand-600">
                <Icon aria-hidden="true" strokeWidth={1.75} className="size-7" />
              </div>
              <h3 className="font-display text-2xl font-semibold">{[copy.title0, copy.title1, copy.title2][i]}</h3>
              <p className="my-4 flex-1 leading-relaxed text-finanza-text">{[copy.body0, copy.body1, copy.body2][i]}</p>
              <a href="#join" className="inline-flex items-center gap-2 font-medium text-brand-600 hover:underline">
                Visit a meeting <ArrowRight className="size-4" aria-hidden="true" />
              </a>
            </article>
          ))}
        </div>
      </FinanzaSection>
      <FinanzaSection id="causes" labelledBy="causes-heading">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <Reveal>
            <Image
              src="/images/mentorship-discussion.webp"
              alt="An illustration of a mentor and student in conversation"
              width={900}
              height={600}
              className="h-auto w-full rounded-xl"
            />
          </Reveal>
          <div>
            <FinanzaHeading id="causes-heading" pill="Rotary worldwide" title="Our areas of focus" />
            {causes.map(([name, detail]) => (
              <div key={name} className="mt-5">
                <h3 className="font-display text-xl font-semibold">{name}</h3>
                <p className="mt-1 text-finanza-text">{detail}</p>
              </div>
            ))}
            <a
              href={ROUTES.causes}
              className="mt-6 inline-flex items-center gap-2 font-semibold text-brand-600 hover:underline"
            >
              Explore Rotary’s seven causes <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </div>
      </FinanzaSection>
      <FinanzaSection id="join" labelledBy="meeting-heading" className="bg-brand-50">
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <FinanzaHeading id="meeting-heading" title={copy.joinTitle} lede={copy.join} />
            <a className={btnPrimary + ' mt-6 gap-2'} href={ROUTES.directory}>
              <MapPin className="size-5" aria-hidden="true" />
              Find the club
            </a>
          </div>
          <div id="membership" className="scroll-mt-28 rounded-xl border border-brand-100 bg-white p-7">
            <h2 className="font-display text-3xl font-semibold">Interested in membership?</h2>
            <p className="mt-4 text-finanza-text">
              Visit a meeting to get to know members and discuss your interests. You can also register your interest
              through Rotary International.
            </p>
            <a className={btnOutline + ' mt-6'} href={ROUTES.join}>
              Learn about membership
            </a>
          </div>
        </div>
      </FinanzaSection>
    </main>
  );
}
