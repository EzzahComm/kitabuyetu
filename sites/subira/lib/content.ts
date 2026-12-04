import { BookOpen, Compass, GraduationCap, HandHeart, Handshake, Laptop, ListChecks, Presentation, UsersRound, type LucideIcon } from 'lucide-react';
import hero from '../public/images/hero-community.webp';
import focus from '../public/images/hero-education.webp';
import programs from '../public/images/hero-programs.webp';

export type NavLink = { label: string; href: string; description?: string };
export type NavGroup = { label: string; items: NavLink[] };
type NavItem = NavLink | NavGroup;

const publicEmail = 'subirainternational0@gmail.com';

export const ROUTES = {
  home: '/',
  donate: `mailto:${publicEmail}?subject=Donation%20enquiry`,
  partner: `mailto:${publicEmail}?subject=Programme%20partnership%20enquiry`,
  pilot: `mailto:${publicEmail}?subject=Youth%20mentorship%20pilot%20enquiry`,
  media: `mailto:${publicEmail}?subject=Media%20enquiry`,
  signIn: 'https://www.kitabuyetu.co.ke/enterprise/login',
  youthMentorship: 'https://bethesda.co.ke/youth-mentorship.html',
};

const programmesLink = { label: 'Programmes', href: '/#programs' };

export const isNavGroup = (item: NavItem): item is NavGroup => 'items' in item;

export const ABOUT_ITEMS: NavLink[] = [
  { label: 'Who We Are', href: '/#about' },
  { label: 'Mission, Vision & Values', href: '/#mission-vision' },
  { label: 'Our Team', href: '/#team' },
  { label: 'Our Approach', href: '/#approach' },
  { label: 'Impact', href: '/#impact' },
  { label: 'Careers', href: '/#careers' },
];

export const ABOUT = {
  introduction:
    'Subira International is a non-governmental organisation registered in Kenya and headquartered in Bungoma Town, Bungoma County.',
  mission:
    'To expand access to education, clean water and affordable healthcare, nurture youth talent, and strengthen food security through practical training and community projects.',
  vision:
    'Communities where children and young people can learn and develop their talents, and families can access essential services and build a more food-secure future.',
  values: ['Inclusion', 'Community partnership', 'Practical learning'],
  approach:
    'We combine direct support, community projects, partnerships and training. Our priorities include scholarships and learning materials, water projects in underserved areas, healthcare partnerships, youth mentorship and practical farming skills.',
  impact:
    'Between 2020 and 2022, Subira enrolled 50 girls at Bethesda Girls High School and supported their tuition, accommodation, meals, books and uniforms.',
};

export const TEAM: { role: string; name?: string; icon: LucideIcon }[] = [
  { icon: Compass, role: 'Executive Director', name: 'Bsp Christine Macheusi Mbani' },
  { icon: ListChecks, role: 'Head of Programs', name: 'Abel Simiyu' },
  { icon: BookOpen, role: 'Director of Training & Learning' },
  { icon: UsersRound, role: 'Head of SELI Program', name: 'Monica Nelima' },
  { icon: Laptop, role: 'Head of IT & Digital', name: 'Polycap Wanyonyi' },
  { icon: Presentation, role: 'Trainer, SELI Program', name: 'Christel Kamonya' },
];

export const CONTACT = {
  location: 'Bungoma Town, Bungoma County, Kenya',
  phones: ['+254 720 053 210', '+254 733 923 010'],
  emails: [publicEmail, 'krisskibali@gmail.com'],
};

type FocusArea = {
  id: string;
  title: string;
  heading: string;
  imageAlt: string;
  paragraphs: string[];
  link?: NavLink;
};

export const FOCUS_AREAS: FocusArea[] = [
  {
    id: 'education',
    imageAlt: 'A pencil and an open exercise book on a classroom desk.',
    title: 'Education',
    heading: 'Scholarships and education',
    paragraphs: [
      'Between 2020 and 2022, Subira enrolled 50 girls at Bethesda Girls High School. Its support covered tuition, accommodation, meals, books and uniforms.',
      'Subira also aims to provide learning facilities and materials for children who need them.',
    ],
    link: { label: 'Read Subira’s account of the school support', href: 'https://bethesda.co.ke/program.html' },
  },
  {
    id: 'water-and-sanitation',
    imageAlt: 'Water flowing from an outdoor tap into a jerrycan.',
    title: 'Water & Sanitation',
    heading: 'Clean drinking water',
    paragraphs: [
      'Subira established water projects in Township and Bukembe West wards. Its project flyer reported that the Township project was operational and served more than 100,000 people per month.',
      'The flyer identified pump replacement as the priority in Bukembe West and named Sirisia and Nambale as locations for planned projects.',
    ],
  },
  {
    id: 'talent-development',
    imageAlt: 'A musician playing an acoustic guitar.',
    title: 'Talent Development',
    heading: 'Music, film and mentorship',
    paragraphs: [
      'Subira identified music and film as starting points for youth talent development. The proposed youth programme would combine creative activities with wellness education, career awareness and sustained mentorship.',
    ],
    link: {
      label: 'Explore the mentorship pilot',
      href: programmesLink.href,
    },
  },
  {
    id: 'healthcare',
    imageAlt: 'A health worker arranging a stethoscope and blood pressure cuff.',
    title: 'Healthcare',
    heading: 'Access to healthcare',
    paragraphs: [
      'Subira aims to help establish health facilities and improve access to affordable care, including for people living with disabilities and other underserved groups.',
      'Its project flyer reported partnerships with eight health facilities in Kenya and medicine distribution valued at more than US$1.5 million. It cited cancer and fistula among the conditions addressed.',
    ],
  },
  {
    id: 'climate-change-and-agriculture',
    imageAlt: 'A farmer tending a young vegetable plant.',
    title: 'Climate Change & Agriculture',
    heading: 'Farming and food security',
    paragraphs: [
      'Subira aims to train community members in modern farming techniques and help them strengthen the management skills needed to improve food security.',
    ],
  },
];

export const FOCUS_LINKS = FOCUS_AREAS.map(({ id, title }) => ({ label: title, href: `/#${id}` }));

const aboutMenu: NavGroup = { label: 'About', items: ABOUT_ITEMS };
const focusMenu: NavGroup = {
  label: 'Focus Areas',
  items: [{ label: 'Focus Areas overview', href: '/#focus-areas' }, ...FOCUS_LINKS],
};
const contactLink = { label: 'Contact', href: '/#contact' };
const involvementMenu: NavGroup = {
  label: 'Get involved',
  items: [
    { label: 'Ways to get involved', href: '/#get-involved' },
    { label: 'Media enquiries', href: '/#media-gallery' },
    { label: 'Support a community project', href: '/#donate' },
    { label: 'Frequently asked questions', href: '/#faq' },
  ],
};

export const NAV_ITEMS: NavItem[] = [aboutMenu, focusMenu, programmesLink, involvementMenu, contactLink];

export const FOOTER_COLUMNS: NavGroup[] = [
  aboutMenu,
  focusMenu,
  involvementMenu,
  {
    label: 'Quick links',
    items: [
      programmesLink,
      contactLink,
      { label: 'Staff sign in', href: ROUTES.signIn },
      { label: 'Enquire about donating', href: ROUTES.donate },
    ],
  },
];

export const SLIDES = [
  { id: 'community', label: 'Community development', image: hero, asset: 'hero-community', alt: 'Community members talking around an outdoor table.' },
  { id: 'education', label: 'Education', image: focus, asset: 'hero-education', alt: 'A teacher guiding students through an exercise in a classroom.' },
  { id: 'programmes', label: 'Programmes', image: programs, asset: 'hero-programs', alt: 'A group examining young vegetables on a farm.' },
];

export const VISITOR_PATHS = [
  { icon: GraduationCap, title: 'Schools and colleges', description: 'Explore the proposed youth mentorship pilot and discuss participation.', label: 'Explore the mentorship pilot', href: programmesLink.href },
  { icon: Handshake, title: 'Community partners', description: 'Talk to the Bungoma team about a local need or an idea for working together.', label: 'Discuss a partnership', href: ROUTES.partner },
  { icon: HandHeart, title: 'Donors and supporters', description: 'Ask how you can help with school essentials, water projects or another area of work.', label: 'Enquire about donating', href: ROUTES.donate },
];
