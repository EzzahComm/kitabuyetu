'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Menu, X, ArrowRight } from 'lucide-react';
import Image from 'next/image';
import { cn } from '@/lib/utils';
import { NAV_ITEMS, ROUTES, isNavGroup, type NavGroup } from '@/lib/content';

function watchLocation(notify: () => void) {
  window.addEventListener('hashchange', notify);
  window.addEventListener('popstate', notify);
  return () => {
    window.removeEventListener('hashchange', notify);
    window.removeEventListener('popstate', notify);
  };
}

function currentLocation() {
  return window.location.pathname + window.location.hash;
}

interface SiteHeaderProps {
  /**
   * `overlay` sits transparently on top of a dark hero and turns solid on
   * scroll. `solid` (the default) is opaque from the first pixel.
   *
   * This prop exists because the previous header was overlay-only: on every
   * page except the home page it painted white text over a white background,
   * so the logo and all five menu items were invisible until you scrolled.
   * Any page whose first section is not dark must use `solid`.
   */
  variant?: 'overlay' | 'solid';
}

/**
 * A single top-nav dropdown. Opens on hover for
 * a mouse, and on click for everything else — touch has no hover, and the
 * button with aria-expanded is what keyboard and screen-reader users operate.
 */
function NavDropdown({ group, transparent, locationHref }: { group: NavGroup; transparent: boolean; locationHref: string }) {
  const [open, setOpen] = useState(false);
  const [lastLocation, setLastLocation] = useState(locationHref);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByHover = useRef(false);
  const active = group.items.some((item) => item.href === locationHref);

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };

  const onPointerEnter = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    if (!open) {
      openedByHover.current = true;
      setOpen(true);
    }
  };

  // A short grace period, so a diagonal move from the label toward the panel
  // does not close it on the way.
  const onPointerLeave = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 150);
  };

  // A mouse click on a panel that hover already opened keeps it open, rather
  // than toggling it shut under the cursor.
  const onClick = () => {
    if (openedByHover.current) {
      openedByHover.current = false;
      return;
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) openedByHover.current = false;
  }, [open]);

  // A route change closes any open dropdown. Adjusted during render — the
  // React-recommended way to derive state from a prop change — rather than
  // an effect that calls setOpen, which trips react-hooks/set-state-in-effect.
  if (locationHref !== lastLocation) {
    setLastLocation(locationHref);
    if (open) setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        if (wrapperRef.current?.contains(document.activeElement)) {
          wrapperRef.current.querySelector('button')?.focus();
        }
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
      <button
        type="button"
        onClick={onClick}
        onPointerEnter={onPointerEnter}
        aria-expanded={open}
        className={cn(
          'flex items-center gap-1.5 rounded-sm py-2 text-[0.9375rem] font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-4 focus-visible:ring-offset-transparent',
          transparent ? 'text-white/80 hover:text-white' : 'text-finanza-text hover:text-brand-500',
          (active || open) && (transparent ? 'text-white' : 'text-brand-500'),
        )}
      >
        {group.label}
        <ChevronDown
          aria-hidden="true"
          className={cn('h-4 w-4 transition-transform duration-300', open && 'rotate-180')}
        />
      </button>

      {open && (
        // pt-3 rather than a margin: the gap stays inside the wrapper, so the
        // pointer crossing it never counts as leaving.
        <div className="absolute left-1/2 top-full z-10 w-80 -translate-x-1/2 pt-3">
          <div className="origin-top rounded-lg border border-brand-100 bg-white py-2 shadow-xl shadow-finanza-dark/8 motion-safe:animate-fade-up">
            {group.items.map((item) => {
              const current = item.href === locationHref;
              return (
                <a
                  key={item.href}
                  href={item.href}
                  aria-current={current ? 'location' : undefined}
                  onClick={() => setOpen(false)}
                  className={cn(
                    'block px-4 py-2.5 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500',
                    current ? 'bg-brand-500' : 'hover:bg-brand-50',
                  )}
                >
                  <span
                    className={cn('block text-[0.9375rem] font-medium', current ? 'text-white' : 'text-finanza-dark')}
                  >
                    {item.label}
                  </span>
                  {item.description && (
                    <span
                      className={cn(
                        'mt-0.5 block text-[0.8125rem] leading-snug',
                        current ? 'text-white/80' : 'text-finanza-text/80',
                      )}
                    >
                      {item.description}
                    </span>
                  )}
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** The same group, rendered as a collapsible section inside the mobile sheet
 *  instead of a floating panel — there is no room for a popover at 320px. */
function MobileNavGroup({ group, locationHref, onNavigate }: { group: NavGroup; locationHref: string; onNavigate: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <li>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between py-3.5 text-base font-medium text-finanza-text focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        {group.label}
        <ChevronDown
          aria-hidden="true"
          className={cn('h-5 w-5 text-brand-500 transition-transform duration-200', expanded && 'rotate-180')}
        />
      </button>
      {expanded && (
        <ul className="space-y-1 pb-3 pl-1">
          {group.items.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                aria-current={item.href === locationHref ? 'location' : undefined}
                onClick={onNavigate}
                className="block rounded-md px-3 py-2.5 text-[0.9375rem] text-finanza-text hover:bg-brand-50 hover:text-brand-500 aria-[current=location]:font-semibold aria-[current=location]:text-brand-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function SiteHeader({ variant = 'solid' }: SiteHeaderProps) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const locationHref = useSyncExternalStore(watchLocation, currentLocation, () => '');
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Use the template's scroll treatment to separate the fixed header from page content.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      setScrolled(y > 12);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  // The panel is closed by every control inside it (each link, both CTAs and
  // the logo call setOpen(false) on click) rather than by an effect watching
  // `locationHref`. Same result, one fewer render pass, and it does not trip
  // react-hooks/set-state-in-effect.

  // Escape closes and returns focus to the toggle; the page behind stops
  // scrolling while the panel is up.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const desktop = window.matchMedia('(min-width: 80rem)');
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector<HTMLElement>('button, a[href]')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      desktop.removeEventListener('change', closeOnDesktop);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const transparent = variant === 'overlay' && !scrolled && !open;

  return (
    <>
      {/* Every public page gets the skip link, because every public page uses
          this header. Putting it in the home page alone would have left the
          other pages reachable only by tabbing through the whole menu. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-60 focus:rounded-md focus:bg-white focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-finanza-dark focus:shadow-lg focus:outline-hidden focus:ring-2 focus:ring-brand-500"
      >
        Skip to content
      </a>

      <header
        className={cn(
          'fixed inset-x-0 top-0 z-50 transition-[background-color,box-shadow] duration-300',
          transparent ? 'bg-transparent' : 'bg-white',
          scrolled && !transparent && 'shadow-[0_0.5rem_1rem_rgba(1,26,65,0.08)]',
        )}
      >
        <div className="mx-auto w-full max-w-[82rem] px-5 sm:px-8 lg:px-10">
          <div className="flex h-16 items-center justify-between gap-6 lg:h-20">
            <a
              href="/"
              onClick={() => setOpen(false)}
              className="flex shrink-0 items-center gap-2.5 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-4 focus-visible:ring-offset-transparent"
              aria-label="Subira International — home"
            >
              {/* Over the hero photo the header is transparent, so the lockup takes the kit's dark-ground colourway. */}
              <Image
                src="/subira-logo-300.png"
                width={300}
                height={94}
                alt=""
                className="h-auto w-40 lg:w-48"
                preload
              />
            </a>

            {/* xl, not lg: the seven items need ~700px, so between 1024 and
                1279px the row overflowed and pushed "Get started" off-screen. */}
            <nav aria-label="Primary" className="hidden xl:block">
              <ul className="flex items-center gap-7">
                {NAV_ITEMS.map((entry) => {
                  if (isNavGroup(entry)) {
                    return (
                      <li key={entry.label}>
                        <NavDropdown group={entry} transparent={transparent} locationHref={locationHref} />
                      </li>
                    );
                  }
                  const active = locationHref === entry.href;
                  return (
                    <li key={entry.href}>
                      <a
                        href={entry.href}
                        aria-current={active ? 'location' : undefined}
                        className={cn(
                          'block rounded-sm py-2 text-[0.9375rem] font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-4 focus-visible:ring-offset-transparent',
                          transparent ? 'text-white/80 hover:text-white' : 'text-finanza-text hover:text-brand-500',
                          active && (transparent ? 'text-white' : 'text-brand-500'),
                        )}
                      >
                        {entry.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="hidden shrink-0 items-center gap-2 xl:flex">
              <a
                href={ROUTES.signIn}
                className={cn(
                  'rounded-lg px-4 py-2.5 text-[0.9375rem] font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent',
                  transparent
                    ? 'text-white/85 hover:bg-white/10 hover:text-white'
                    : 'text-finanza-text hover:bg-brand-50 hover:text-brand-500',
                )}
              >
                Staff sign in
              </a>
              <a
                href={ROUTES.donate}
                className="group inline-flex items-center gap-2 rounded-lg bg-brand-500 px-5 py-2.5 text-[0.9375rem] font-medium text-white transition-colors duration-300 hover:bg-brand-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
              >
                Enquire about donating
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </a>
            </div>

            <button
              ref={toggleRef}
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls="site-menu"
              className={cn(
                '-mr-2 rounded-lg border p-2 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 xl:hidden',
                transparent
                  ? 'border-white/30 text-white hover:bg-white/10'
                  : 'border-finanza-dark/10 text-finanza-text hover:bg-brand-50',
              )}
            >
              <span className="sr-only">{open ? 'Close menu' : 'Open menu'}</span>
              {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>

        {/* Mobile panel. Full-height sheet rather than a dropdown: at 320 px the
          nav plus two CTAs do not fit under the bar without cramping, and a
          sheet gives each target a comfortable 48 px row. Groups collapse
          into an accordion — there is no room for a floating popover here. */}
        <div
          id="site-menu"
          ref={panelRef}
          hidden={!open}
          className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-finanza-dark/[0.07] bg-white lg:max-h-[calc(100dvh-5rem)] xl:hidden"
        >
          <nav aria-label="Primary" className="px-5 py-4 sm:px-8">
            <ul className="divide-y divide-finanza-dark/[0.07]">
              {NAV_ITEMS.map((entry) => {
                if (isNavGroup(entry)) {
                  return <MobileNavGroup key={entry.label} group={entry} locationHref={locationHref} onNavigate={() => setOpen(false)} />;
                }
                const active = locationHref === entry.href;
                return (
                  <li key={entry.href}>
                    <a
                      href={entry.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? 'location' : undefined}
                      className={cn(
                        'flex items-center justify-between py-3.5 text-base font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500',
                        active ? 'text-brand-500' : 'text-finanza-text',
                      )}
                    >
                      {entry.label}
                      <ArrowRight aria-hidden="true" className="h-4 w-4 text-brand-500/60" />
                    </a>
                  </li>
                );
              })}
            </ul>
            <div className="mt-6 flex flex-col gap-3">
              <a
                href={ROUTES.donate}
                onClick={() => setOpen(false)}
                className="inline-flex items-center justify-center rounded-lg bg-brand-500 px-5 py-3.5 text-base font-medium text-white hover:bg-brand-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
              >
                Enquire about donating
              </a>
              <a
                href={ROUTES.signIn}
                onClick={() => setOpen(false)}
                className="inline-flex items-center justify-center rounded-lg border border-brand-500 px-5 py-3.5 text-base font-medium text-brand-500 hover:bg-brand-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
              >
                Staff sign in
              </a>
            </div>
          </nav>
        </div>
      </header>
    </>
  );
}

export default SiteHeader;
