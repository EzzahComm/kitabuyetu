'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth/context';
import { cn } from '@/lib/utils';

const pages = [
  { id: 'outreach', label: 'Enterprise Outreach', href: '/admin/marketing/enterprise-outreach' },
  { id: 'social', label: 'Social review', href: '/admin/marketing/social' },
  { id: 'newsletter', label: 'Newsletter', href: '/admin/newsletter' },
] as const;

export function MarketingNav({ active }: { active: (typeof pages)[number]['id'] }) {
  const { user } = useAuth();
  const canReview = user?.platformRole === 'super_admin' || user?.platformRole === 'ceo';

  return (
    <nav aria-label="Marketing" className="flex flex-wrap gap-2 border-b pb-2">
      {pages
        .filter((page) => page.id === 'newsletter' || canReview)
        .map((page) => (
          <Link
            key={page.id}
            href={page.href}
            aria-current={page.id === active ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2',
              page.id === active ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {page.label}
          </Link>
        ))}
    </nav>
  );
}
