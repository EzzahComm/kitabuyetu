/* ────────────────────────────────────────────────────────────────────────────
 * Public routes, navigation and footer structure.
 *
 * Split out of content.ts on purpose: the header is a client component, and
 * content.ts holds ~20 lucide icon references at module scope. Importing the
 * nav from there would drag every one of those icons into the client bundle
 * for a menu that renders none of them. This module is icon-free and free to
 * cross the server/client boundary.
 *
 * THE INVARIANT: every href below resolves to a real page in `app/`. A
 * previous version of the footer shipped 10 dead links out of 16 (see its own
 * note in git history) — "the link works" is checked here, once.
 * ──────────────────────────────────────────────────────────────────────────── */
import { CAREERS_EMAIL, DEPARTMENTS } from '@/lib/departments';

export const ROUTES = {
  home: '/',
  opportunities: '/opportunities',
  jobs: '/jobs',
  events: '/events',
  store: '/store',
  signIn: '/login',
  forgotPassword: '/forgot-password',
  startGroup: '/register',
  startOrganization: '/register-organization',
  startCampaign: '/start-campaign',
  pricing: '/pricing',
  contact: '/contact',
  support: '/support',
  docs: '/docs',
  status: '/status',
  resources: '/resources',

  // About
  about: '/about',
  aboutTeam: '/about/team',
  aboutImpact: '/about/impact',

  // Products
  products: '/products',
  bookkeeper: '/bookkeeper',
  chamaReminder: '/chama-reminder',
  fundraise: '/fundraise',
  // Deliberately NOT `/enterprise` — that path is the authenticated
  // organization portal (`app/(enterprise)/enterprise`), a real logged-in
  // dashboard, not a marketing page. Reusing it for a public pitch would put
  // a sign-in gate where a prospect expects a description of the product.
  enterprise: '/enterprise-solutions',

  // Ecosystem
  ecosystem: '/ecosystem',
  ecosystemDonors: '/ecosystem/donors',
  ecosystemOrganizations: '/ecosystem/organizations',
  ecosystemMarketplace: '/ecosystem/marketplace',
  ecosystemPrograms: '/ecosystem/programs',

  // Legal. See the note on LEGAL_ITEMS below for which documents are real policy text.
  legal: '/legal',
  legalTerms: '/legal/terms',
  legalPrivacy: '/legal/privacy',
  legalDataProtection: '/legal/data-protection',

  // Careers
  careers: '/careers',

  memberApp: '/me',
  orgPortal: '/enterprise',
  backoffice: '/admin-login',
} as const;

/** In-page anchors on the home page, referenced from the header and footer —
 *  so the ids are declared once instead of as loose strings in three files. */
export const SECTION_IDS = {
  paths: 'who-its-for',
  solution: 'what-it-does',
  communities: 'communities',
  showcase: 'product',
  howItWorks: 'how-it-works',
  ecosystem: 'ecosystem',
  payments: 'payments',
  pricing: 'pricing',
  trust: 'security',
  faq: 'faq',
  blog: 'blog',
  campaigns: 'campaigns',
} as const;

export interface NavLink {
  label: string;
  href: string;
  description?: string;
}

/** A top-nav item that opens a dropdown of related pages, rather than
 *  navigating directly. */
export interface NavGroup {
  label: string;
  items: NavLink[];
}

export type NavEntry = NavLink | NavGroup;

export function isNavGroup(entry: NavEntry): entry is NavGroup {
  return 'items' in entry;
}

export const ABOUT_ITEMS: NavLink[] = [
  {
    label: 'Who We Are',
    href: ROUTES.about,
    description: 'Our story, mission, vision, values and approach.',
  },
  {
    label: 'Mission, Vision & Values',
    href: `${ROUTES.about}#mission-vision`,
    description: 'The purpose and principles guiding our work.',
  },
  { label: 'Our Team', href: ROUTES.aboutTeam, description: 'The people and expertise behind the platform.' },
  { label: 'Our Approach', href: `${ROUTES.about}#our-approach`, description: 'How we build and grow responsibly.' },
  { label: 'Impact', href: ROUTES.aboutImpact, description: 'What digitizing group administration is changing.' },
  { label: 'Careers', href: ROUTES.careers, description: 'Open roles, and how to join the team.' },
];

export const PRODUCT_ITEMS: NavLink[] = [
  {
    label: 'Bookkeeper',
    href: ROUTES.bookkeeper,
    description: 'Contributions, loans and welfare — books that balance.',
  },
  {
    label: 'Chama Reminder / Kumbusha',
    href: ROUTES.chamaReminder,
    description: 'Automatic SMS reminders. Nothing to set up.',
  },
  {
    label: 'Fundraise / Changi$ha',
    href: ROUTES.fundraise,
    description: 'Campaigns, supporter contributions and fundraising records.',
  },
  {
    label: 'Enterprise',
    href: ROUTES.enterprise,
    description: 'Coordinate organisations, programmes and institutional reporting.',
  },
];

export const ECOSYSTEM_ITEMS: NavLink[] = [
  {
    label: 'Donors',
    href: ROUTES.ecosystemDonors,
    description: 'A developing pathway for institutional partnerships and community programmes.',
  },
  {
    label: 'Multigroup Organizations',
    href: ROUTES.ecosystemOrganizations,
    description: 'One login, every group and branch you run.',
  },
  {
    label: 'Opportunities hub',
    href: ROUTES.opportunities,
    description: 'Browse funding, events, jobs and products.',
  },
  { label: 'Jobs board', href: ROUTES.jobs, description: 'Find vacancies and internships.' },
  {
    label: 'Marketplace',
    href: ROUTES.ecosystemMarketplace,
    description: 'Explore partner grants, training and services.',
  },
  {
    label: 'Community fundraisers',
    href: ROUTES.ecosystemPrograms,
    description: 'Support active Changi$ha campaigns.',
  },
];

export const PRICING_ITEMS: NavLink[] = [
  {
    label: 'Bookkeeper',
    href: ROUTES.pricing,
    description: 'Financial and membership management for community organisations.',
  },
  {
    label: 'Chama Reminder / Kumbusha',
    href: `${ROUTES.pricing}#chama-reminder`,
    description: 'SMS reminders and group announcements.',
  },
  {
    label: 'Changi$ha',
    href: `${ROUTES.pricing}#changisha`,
    description: 'Plans from KES 100 a month, plus a small fee per withdrawal.',
  },
  {
    label: 'Enterprise',
    href: `${ROUTES.pricing}#enterprise`,
    description: 'Plans for organisations overseeing multiple groups.',
  },
];

/**
 * Primary navigation. About, Products, Enterprise, Resources and Pricing are dropdowns
 * (`NavGroup`); everything else is a direct link. `isNavGroup` narrows which
 * is which in the header, so it stays a single typed array rather than two
 * parallel lists that can drift apart.
 */
export const NAV_ITEMS: NavEntry[] = [
  {
    label: 'Products',
    items: [
      ...PRODUCT_ITEMS.filter((item) => item.href !== ROUTES.enterprise),
      { label: 'How it works', href: '/how-it-works' },
    ],
  },
  {
    label: 'Enterprise',
    items: [
      { label: 'Enterprise overview', href: ROUTES.enterprise },
      { label: 'Websites and integrations', href: `${ROUTES.enterprise}#enterprise-services` },
      { label: 'Enterprise plans', href: `${ROUTES.enterprise}#enterprise-plans` },
      { label: 'Request a quote', href: ROUTES.contact },
    ],
  },
  { label: 'Events', href: ROUTES.events },
  { label: 'Store', href: ROUTES.store },
  { label: 'Opportunities', href: ROUTES.opportunities },
  { label: 'Pricing', items: PRICING_ITEMS },
  {
    label: 'Resources',
    items: [
      { label: 'About us', href: ROUTES.about },
      { label: 'Careers', href: ROUTES.careers },
      { label: 'Blog and guides', href: ROUTES.resources },
      { label: 'Ecosystem', href: ROUTES.ecosystem },
      { label: 'Help centre', href: ROUTES.support },
      { label: 'Contact', href: ROUTES.contact },
    ],
  },
];

/** Flattened for anywhere that still just needs "every real nav destination"
 *  (e.g. a sitemap or a flat search index), without the dropdown grouping. */
export const NAV_LINKS: NavLink[] = NAV_ITEMS.flatMap((entry) => (isNavGroup(entry) ? entry.items : [entry]));

export interface FooterColumn {
  heading: string;
  links: NavLink[];
}

/**
 * Privacy and Terms (app/legal/privacy, app/legal/terms) hold real policy
 * text supplied directly by the business owner, published 2026-09. Data
 * Protection (app/legal/data-protection) is still a deliberate placeholder —
 * a wrong policy document for a product handling real money and personal
 * data is a liability, not a marketing choice, so nobody should draft it
 * except counsel or the business owner themself. Do not generate policy
 * language for it.
 *
 * Shared by the footer, the /legal hub and each document's "other documents"
 * rail, so a new policy is published by adding one entry here.
 */
export const LEGAL_ITEMS: NavLink[] = [
  {
    label: 'Terms & Conditions',
    href: ROUTES.legalTerms,
    description: 'The agreement that governs using Kitabu Yetu, its payment services and communications.',
  },
  {
    label: 'Privacy Policy',
    href: ROUTES.legalPrivacy,
    description: 'What personal information we collect, why, who receives it, and the rights you have over it.',
  },
  {
    label: 'Data Protection',
    href: ROUTES.legalDataProtection,
    description: 'Where our Data Protection Act, 2019 registration and compliance programme stands.',
  },
];

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    heading: 'Products',
    links: [...PRODUCT_ITEMS, { label: 'Events', href: ROUTES.events }, { label: 'Store', href: ROUTES.store }],
  },
  {
    heading: 'Ecosystem',
    links: ECOSYSTEM_ITEMS,
  },
  {
    heading: 'Resources',
    links: [
      { label: 'Blog', href: ROUTES.resources },
      { label: 'Guides', href: `${ROUTES.resources}?category=guide` },
      { label: 'Case studies', href: `${ROUTES.resources}?category=case-study` },
    ],
  },
  {
    heading: 'Company',
    links: [
      { label: 'Our Story', href: ROUTES.about },
      { label: 'Team', href: ROUTES.aboutTeam },
      { label: 'Impact', href: ROUTES.aboutImpact },
      { label: 'Careers', href: ROUTES.careers },
      { label: 'Legal', href: ROUTES.legal },
      { label: 'How it works', href: `/#${SECTION_IDS.howItWorks}` },
      { label: 'Pricing', href: ROUTES.pricing },
      { label: 'Contact', href: ROUTES.contact },
    ],
  },
  {
    heading: 'Legal',
    links: LEGAL_ITEMS,
  },
];

/**
 * Contact details, published in the footer, /contact, /support and the homepage JSON-LD.
 * Phones are international format (+254, no trunk 0): a leading 0 after +254 makes the
 * number undialable. Build call links with telHref(), never by hand.
 */
export const CONTACT = {
  email: DEPARTMENTS.general.email,
  // Recruiting goes to the HR mailbox (there is no careers@ mailbox).
  careersEmail: CAREERS_EMAIL,
  supportEmail: DEPARTMENTS.support.email,
  billingEmail: DEPARTMENTS.billing.email,
  enterpriseEmail: DEPARTMENTS.enterprise.email,
  phones: ['+254 182 625 807'],
  city: 'Nairobi, Kenya',
} as const;

/** `tel:` link for a CONTACT phone: its digits with the leading +, spaces dropped. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/\s/g, '')}`;
}

/** WhatsApp click-to-chat link for a CONTACT phone (wa.me takes digits only, no +). */
export function whatsappHref(phone: string, text?: string): string {
  const base = `https://wa.me/${phone.replace(/\D/g, '')}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

export type SocialPlatform = 'facebook' | 'x' | 'linkedin' | 'instagram' | 'youtube' | 'whatsapp';

export interface SocialLink {
  platform: SocialPlatform;
  label: string;
  /** null until the real profile URL is supplied: the icon still renders, but not as a link. */
  href: string | null;
}

/**
 * Social profiles shown in the header, footer and team cards. To publish one,
 * set its `href` to the full profile URL — nothing else needs to change.
 */
export const SOCIAL_LINKS: SocialLink[] = [
  { platform: 'facebook', label: 'Facebook', href: 'https://www.facebook.com/profile.php?id=61593473970354' },
  { platform: 'x', label: 'X (Twitter)', href: 'https://x.com/KitabuYetu' },
  { platform: 'linkedin', label: 'LinkedIn', href: 'https://www.linkedin.com/in/polycap-wanyonyi-ezzahcomm-642505167' },
  { platform: 'instagram', label: 'Instagram', href: 'https://www.instagram.com/kitabuyetu/' },
  { platform: 'youtube', label: 'YouTube', href: 'https://www.youtube.com/@KitabuYetu' },
  { platform: 'whatsapp', label: 'WhatsApp', href: whatsappHref(CONTACT.phones[0]) },
];

/** The founder's own profiles, for the team card — personal, not the company's. Same rule: fill in `href`. */
export const FOUNDER_SOCIAL_LINKS: SocialLink[] = [
  {
    platform: 'linkedin',
    label: 'Polycap Wanyonyi on LinkedIn',
    href: 'https://www.linkedin.com/in/polycap-wanyonyi-ezzahcomm-642505167',
  },
  { platform: 'x', label: 'Polycap Wanyonyi on X', href: 'https://x.com/KitabuYetu' },
  { platform: 'facebook', label: 'Polycap Wanyonyi on Facebook', href: null },
];
