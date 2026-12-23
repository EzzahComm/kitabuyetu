'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Building2,
  Landmark,
  Users,
  CreditCard,
  Headphones,
  ScrollText,
  BellRing,
  BarChart3,
  Flag,
  ShieldAlert,
  Activity,
  MapPin,
  Settings,
  Coins,
  Wallet,
  Store,
  Handshake,
  ClipboardList,
  HeartHandshake,
  Mail,
  Briefcase,
  UserPlus,
  Link2,
  HandCoins,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/context';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { BrandWordmark } from '@/components/branding/BrandLockup';
import { PortalSidebar, type PortalNavSection } from '@/components/shared/portal-sidebar';

const NAV: PortalNavSection[] = [
  {
    title: 'Core',
    items: [
      { href: '/admin', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/admin/operations', label: 'Enterprise operations', icon: Activity },
      { href: '/admin/organizations', label: 'Organizations', icon: Landmark },
      { href: '/admin/websites', label: 'Website editor', icon: Landmark },
      { href: '/admin/groups', label: 'Groups', icon: Building2 },
      { href: '/admin/users', label: 'Members', icon: Users },
      { href: '/admin/billing-admin', label: 'Billing', icon: CreditCard },
      { href: '/admin/communications', label: 'Communications', icon: Wallet },
      { href: '/admin/sms-pricing', label: 'SMS Pricing', icon: Coins },
      { href: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
      { href: '/admin/geography', label: 'Geography', icon: MapPin },
    ],
  },
  {
    title: 'Risk & Compliance',
    items: [
      { href: '/admin/risk', label: 'Risk & Fraud', icon: ShieldAlert },
      ...(process.env.NEXT_PUBLIC_FINANCE_REVIEW_PILOT === 'enabled'
        ? [{ href: '/admin/approvals', label: 'Approval Centre', icon: ClipboardList }]
        : []),
      { href: '/admin/monitoring', label: 'Monitoring', icon: Activity },
    ],
  },
  {
    title: 'Ecosystem',
    items: [
      { href: '/admin/ecosystem/partners', label: 'Partners', icon: Handshake },
      { href: '/admin/ecosystem/opportunities', label: 'Opportunities', icon: Store },
      { href: '/admin/ecosystem/applications', label: 'Applications', icon: ClipboardList },
      { href: '/admin/organization-group-links', label: 'Group-Org Links', icon: Link2 },
      { href: '/admin/campaigns', label: 'Changi$ha', icon: HeartHandshake },
    ],
  },
  {
    title: 'People',
    items: [
      { href: '/admin/hr/work', label: 'My staff work', icon: ClipboardList },
      { href: '/admin/hr', label: 'HR', icon: Briefcase },
      { href: '/admin/careers', label: 'Careers', icon: UserPlus },
    ],
  },
  {
    title: 'Marketing',
    items: [
      { href: '/admin/marketing/enterprise-outreach', label: 'Enterprise Outreach', icon: Mail },
      { href: '/admin/newsletter', label: 'Newsletter', icon: Mail },
    ],
  },
  {
    title: 'Operations',
    items: [
      { href: '/admin/support', label: 'Support Center', icon: Headphones },
      { href: '/admin/mpesa-unrouted', label: 'Unrouted Payments', icon: Wallet },
      { href: '/admin/disbursements', label: 'Member Disbursements', icon: HandCoins },
      { href: '/admin/audit-logs', label: 'Audit Logs', icon: ScrollText },
      { href: '/admin/activity', label: 'Platform Activity', icon: BellRing },
      { href: '/admin/feature-flags', label: 'Feature Flags', icon: Flag },
    ],
  },
  {
    title: 'System',
    items: [{ href: '/admin/settings', label: 'Settings', icon: Settings }],
  },
];

interface AdminSidebarProps {
  open: boolean;
  onClose: () => void;
}

export function AdminSidebar({ open, onClose }: AdminSidebarProps) {
  const pathname = usePathname();
  const { user } = useAuth();

  const isActive = (href: string) => (href === '/admin' ? pathname === href : pathname.startsWith(href));

  return (
    <PortalSidebar
      open={open}
      onClose={onClose}
      variant="light"
      collapsible
      searchable
      widthExpanded="w-[240px]"
      widthCollapsed="w-[60px]"
      sections={
        user?.platformRole === 'super_admin'
          ? NAV
          : NAV.map((section) => ({
              ...section,
              items: section.items.filter((item) => {
                if (
                  item.href === '/admin/communications' ||
                  item.href === '/admin/approvals' ||
                  item.href === '/admin/websites'
                )
                  return false;
                return (
                  user?.platformRole === 'ceo' ||
                  (!item.href.startsWith('/admin/ecosystem/') &&
                    ![
                      '/admin/activity',
                      '/admin/sms-pricing',
                      '/admin/campaigns',
                      '/admin/organization-group-links',
                      '/admin/disbursements',
                      '/admin/newsletter',
                      '/admin/operations',
                      '/admin/billing-admin',
                      '/admin/marketing/enterprise-outreach',
                    ].includes(item.href))
                );
              }),
            }))
      }
      isActive={isActive}
      logo={(collapsed) =>
        collapsed ? (
          <Link href="/admin" aria-label="Kitabu Yetu admin home" title="Kitabu Yetu admin home">
            <BrandLogo size={32} alt="Kitabu Yetu" />
          </Link>
        ) : (
          <Link href="/admin" className="flex items-center gap-2.5 min-w-0" aria-label="Kitabu Yetu admin home">
            <BrandLogo size={28} alt="" />
            <div className="min-w-0">
              <p className="truncate leading-none">
                <BrandWordmark fontSize={15} />
              </p>
              <p className="text-[10px] text-brand-blue-500 font-medium tracking-wide mt-0.5">ADMIN CONSOLE</p>
            </div>
          </Link>
        )
      }
      footer={(collapsed) =>
        user && !collapsed ? (
          <div className="px-2 py-1.5 mb-1.5 rounded-md bg-muted">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center shrink-0">
                <span className="text-[10px] font-bold text-white">
                  {user.firstName?.[0]}
                  {user.lastName?.[0]}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground truncate">
                  {user.firstName} {user.lastName}
                </p>
                <p className="text-[10px] text-blue-600 font-medium capitalize">
                  {user.platformRole?.replace('_', ' ')}
                </p>
              </div>
            </div>
          </div>
        ) : null
      }
    />
  );
}
