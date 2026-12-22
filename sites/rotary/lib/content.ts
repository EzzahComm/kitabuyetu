import hero from '../public/images/hero-community.webp';
import focus from '../public/images/hero-education.webp';
import programs from '../public/images/hero-programs.webp';

export type NavLink = { label: string; href: string; description?: string };
export type NavGroup = { label: string; items: NavLink[] };
type NavItem = NavLink | NavGroup;

export const SLIDES = [
  {
    id: 'community',
    label: 'Community development',
    image: hero,
    asset: 'hero-community',
    alt: 'Community members talking around an outdoor table.',
  },
  {
    id: 'education',
    label: 'Education',
    image: focus,
    asset: 'hero-education',
    alt: 'A teacher guiding students through an exercise in a classroom.',
  },
  {
    id: 'programmes',
    label: 'Programmes',
    image: programs,
    asset: 'hero-programs',
    alt: 'A group examining young vegetables on a farm.',
  },
];

export const ROUTES = {
  signIn: 'https://www.kitabuyetu.co.ke/enterprise-access/rotarybungoma.kitabuyetu.co.ke',
  member: 'https://www.kitabuyetu.co.ke/login',
  visit: '/#join',
  directory: 'https://my.rotary.org/en/club-search',
  join: 'https://www.rotary.org/en/get-involved/join',
  causes: 'https://www.rotary.org/en/our-causes',
};
export const isNavGroup = (item: NavItem): item is NavGroup => 'items' in item;
const about = { label: 'About us', href: '/#about' };
const service = { label: 'Get involved', href: '/#service' };
const visit = { label: 'Visit a meeting', href: ROUTES.visit };
const causes = { label: 'Areas of focus', href: '/#causes' };
const membership = { label: 'Membership', href: '/#membership' };
export const NAV_ITEMS: NavItem[] = [about, causes, service, visit, membership];
export const FOOTER_COLUMNS: NavGroup[] = [
  { label: 'Our club', items: [about, visit] },
  { label: 'Service', items: [causes, service] },
  { label: 'Connect', items: [{ label: 'Club directory', href: ROUTES.directory }, membership] },
  {
    label: 'Sign in',
    items: [
      { label: 'Members', href: ROUTES.member },
      { label: 'Staff', href: ROUTES.signIn },
    ],
  },
];
