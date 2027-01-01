import { hostname, platform } from './content.mjs';
import { requestPublishedFeed } from './live-content.mjs';

const get = id => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const link = (label, href) => {
  const node = el('a', label, 'button dark');
  node.href = href;
  node.rel = 'noreferrer';
  return node;
};
function empty(container, message) {
  container.replaceChildren(el('p', message, 'empty'));
}
function render(feed) {
  get('headline').textContent = feed.headline;
  get('intro').textContent = feed.intro;
  get('staff-login').href = `${platform}/enterprise-access/${hostname}`;
  const catalogue = get('catalogue');
  catalogue.replaceChildren();
  if (!feed.products.length) empty(catalogue, 'No products have been published yet.');
  for (const p of feed.products) {
    const card = el('article', '', 'product');
    if (p.photo) {
      const img = el('img');
      img.src = p.photo;
      img.alt = p.name;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      card.append(img);
    }
    card.append(el('h3', p.name), el('p', p.description), el('p', p.price, 'price'));
    if (p.enquiry) card.append(link('Enquire on WhatsApp ↗', p.enquiry));
    else if (!p.available) card.append(el('p', 'Unavailable'));
    catalogue.append(card);
  }
  const events = get('event-list');
  events.replaceChildren();
  if (!feed.events.length) empty(events, 'No events have been published yet.');
  for (const e of feed.events) {
    const card = el('article', '', 'event');
    card.append(el('p', e.kind + (e.past ? ' · Past event' : '')), el('h3', e.title), el('p', e.date));
    if (e.venue) card.append(el('p', e.venue));
    if (e.url) card.append(link(e.action + ' ↗', e.url));
    events.append(card);
  }
  if (feed.campaign) get('campaign').replaceChildren(link('Support this campaign ↗', feed.campaign));
  if (feed.contact) get('public-contact').replaceChildren(link('Enquire on WhatsApp ↗', feed.contact));
}

function configureLiveMode() {
  const mode = document.documentElement.dataset.liveContent;
  const direct = mode === 'direct';
  if (mode !== 'on-demand' && !direct) return;
  if (direct && window.location.origin !== `https://${hostname}`) return;
  const buttons = Array.from(document.querySelectorAll('[data-live-load]'));
  const status = get('feed-status');
  const ids = ['headline', 'intro', 'catalogue', 'event-list', 'campaign', 'public-contact'];
  // Keep only the static release copy, never a fetched CMS snapshot. Reset live
  // links/prices before every request and on loss of connectivity.
  const baseline = ids.map(id => [id, Array.from(get(id).childNodes, node => node.cloneNode(true))]);
  const staffHref = get('staff-login').getAttribute('href');
  const restore = () => {
    for (const [id, children] of baseline) get(id).replaceChildren(...children.map(node => node.cloneNode(true)));
    get('staff-login').setAttribute('href', staffHref);
  };
  const announce = text => {
    status.hidden = false;
    status.textContent = text;
  };
  let pending;
  let generation = 0;
  const setBusy = value => { for (const button of buttons) button.disabled = value; };
  const unavailable = 'Live updates are temporarily unavailable. You can continue browsing the public website.';
  async function refresh(button) {
    if (pending) return;
    button.after(status);
    const current = ++generation;
    const controller = new AbortController();
    pending = controller;
    restore();
    setBusy(true);
    announce('Checking the latest published updates…');
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const result = await requestPublishedFeed({ enabled: true, direct, signal: controller.signal });
      if (current !== generation) return;
      if (result.status === 'ready') {
        render(result.feed);
        announce('Latest published updates loaded.');
      } else {
        announce(result.status === 'unpublished' ? 'There are no live updates published. You can continue browsing.' : unavailable);
      }
    } finally {
      clearTimeout(timeout);
      if (current === generation) { pending = undefined; setBusy(false); }
    }
  }
  for (const button of buttons) {
    button.hidden = false;
    button.addEventListener('click', () => refresh(button));
  }
  window.addEventListener('offline', () => {
    ++generation;
    pending?.abort();
    pending = undefined;
    restore();
    setBusy(false);
    announce(unavailable);
  });
}

// Keep all navigation visible without JS. Enhance only after the handler exists.
export function configureNavigation() {
  const header = document.querySelector('.site-header');
  const toggle = header?.querySelector('.menu-toggle');
  const nav = get('main-navigation');
  if (!header || !toggle || !nav || !window.matchMedia) return;
  const mobile = window.matchMedia('(max-width: 820px)');
  const links = Array.from(nav.querySelectorAll('a[href^="#"]'));
  const pairs = links.map(link => [link, get(link.getAttribute('href').slice(1))]);
  const setMenu = open => {
    toggle.setAttribute('aria-expanded', String(open));
    nav.hidden = mobile.matches && !open;
    toggle.hidden = !mobile.matches;
  };
  toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
  header.addEventListener('keydown', event => {
    if (event.key === 'Escape' && mobile.matches && toggle.getAttribute('aria-expanded') === 'true') {
      setMenu(false);
      toggle.focus();
    }
  });
  for (const [anchor, target] of pairs) anchor.addEventListener('click', () => {
    if (mobile.matches) {
      setMenu(false);
      target?.focus({ preventScroll: true });
    }
  });
  const syncViewport = () => {
    const focusWasInMenu = nav.contains(document.activeElement);
    setMenu(false);
    if (mobile.matches && focusWasInMenu) toggle.focus();
  };
  if (mobile.addEventListener) mobile.addEventListener('change', syncViewport);
  else mobile.addListener?.(syncViewport);
  header.dataset.menuEnhanced = '';
  syncViewport();

  // A passive, frame-coalesced scroll handler for the current section; no
  // observers or listeners touch the backend.
  let pendingFrame = false;
  const update = () => {
    pendingFrame = false;
    header.classList.toggle('is-scrolled', window.scrollY > 32);
    const offset = header.getBoundingClientRect().bottom + 32;
    let active = null;
    for (const [anchor, target] of pairs) {
      if (target) {
        const bounds = target.getBoundingClientRect();
        if (bounds.top <= offset && bounds.bottom > offset) active = anchor;
      }
    }
    for (const [anchor] of pairs) {
      if (anchor === active) anchor.setAttribute('aria-current', 'location');
      else anchor.removeAttribute('aria-current');
    }
  };
  window.addEventListener('scroll', () => {
    if (!pendingFrame) { pendingFrame = true; window.requestAnimationFrame(update); }
  }, { passive: true });
  update();
}

export function configureEditorialMotion() {
  if (!window.IntersectionObserver || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const observer = new window.IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      entry.target.classList.add('reveal-in');
      observer.unobserve(entry.target);
    }
  }, { threshold: .12 });
  // Content never starts hidden. If JS or the observer is unavailable, the
  // original document remains entirely visible and navigable.
  for (const section of document.querySelectorAll('[data-reveal]')) observer.observe(section);
}
if (typeof document !== 'undefined') {
  configureLiveMode();
  configureNavigation();
  configureEditorialMotion();
}
