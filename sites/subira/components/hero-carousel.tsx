'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { btnOutline, btnPrimary } from './finanza';
import { ROUTES, SLIDES } from '@/lib/content';

const ROTATION_MS = 6000;
const edgeControl =
  'absolute top-1/2 z-20 hidden h-12 w-12 -translate-y-1/2 items-center justify-center bg-brand-500 text-white transition-colors hover:bg-brand-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-300 lg:flex';

export function HeroCarousel() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const go = useCallback((delta: number) => setIndex((i) => (i + delta + SLIDES.length) % SLIDES.length), []);
  const rotating = !paused && !hovering && !reducedMotion;

  useEffect(() => {
    if (!rotating) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      timer = setInterval(() => go(1), ROTATION_MS);
    };
    const stop = () => clearInterval(timer);
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [rotating, go]);

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Explore Subira International"
      className="relative isolate overflow-hidden bg-brand-100 pt-16 lg:bg-white lg:pt-20"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHovering(false);
      }}
    >
      <div className="mx-auto grid max-w-[90rem] lg:min-h-[36rem] lg:grid-cols-2">
        <div className="flex flex-col justify-center px-5 py-10 sm:px-8 lg:py-20 lg:pl-20 lg:pr-10">
          <p className="mb-4 font-semibold text-brand-600">Subira International · Bungoma, Kenya</p>
          <h1 className="max-w-xl font-display text-4xl font-bold leading-[1.08] text-finanza-dark sm:text-5xl xl:text-6xl">
            Education, clean water and healthcare in western Kenya
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-finanza-text">
            We work with communities to help children stay in school, nurture young people’s talents and strengthen food security.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a href="/#focus-areas" className={btnPrimary}>Explore our work</a>
            <a href={ROUTES.partner} className={cn(btnOutline, 'bg-white')}>Partner with us</a>
          </div>
        </div>
        <div className="relative isolate aspect-[16/10] overflow-hidden lg:aspect-auto">
          {SLIDES.map((slide, i) => (
            <div
              key={slide.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${SLIDES.length}: ${slide.label}`}
              aria-hidden={i !== index}
              className={cn('absolute inset-0 transition-opacity duration-700 motion-reduce:transition-none', i === index ? 'opacity-100' : 'opacity-0')}
            >
              <picture>
                <source
                  type="image/webp"
                  srcSet={`/images/${slide.asset}-640.webp 640w, /images/${slide.asset}-960.webp 960w, ${slide.image.src} ${slide.image.width}w`}
                  sizes="(min-width: 1440px) 720px, (min-width: 1024px) 50vw, 100vw"
                />
                <Image
                  src={slide.image}
                  alt={slide.alt}
                  fill
                  className="object-cover"
                  loading={i === 0 ? 'eager' : 'lazy'}
                  fetchPriority={i === 0 ? 'high' : 'low'}
                />
              </picture>
            </div>
          ))}
          <button type="button" onClick={() => go(-1)} className={cn(edgeControl, 'left-0 rounded-r-full pr-1')}>
            <ChevronLeft aria-hidden="true" className="h-6 w-6" />
            <span className="sr-only">Previous slide</span>
          </button>
          <button type="button" onClick={() => go(1)} className={cn(edgeControl, 'right-0 rounded-l-full pl-1')}>
            <ChevronRight aria-hidden="true" className="h-6 w-6" />
            <span className="sr-only">Next slide</span>
          </button>
          <div className="absolute inset-x-0 bottom-3 z-20 mx-auto flex w-fit items-center rounded-full bg-white px-2 shadow-sm">
            {SLIDES.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Show ${slide.label}`}
                aria-current={i === index ? 'true' : undefined}
                className="grid size-11 place-items-center rounded-full focus-visible:outline-brand-500"
              >
                <span aria-hidden="true" className={cn('h-2.5 rounded-full', i === index ? 'w-6 bg-brand-600' : 'w-2.5 bg-brand-300')} />
              </button>
            ))}
            {!reducedMotion && (
              <button
                type="button"
                onClick={() => setPaused((v) => !v)}
                aria-label={paused ? 'Resume slideshow' : 'Pause slideshow'}
                className="flex size-11 items-center justify-center rounded-full text-brand-500 hover:bg-brand-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
