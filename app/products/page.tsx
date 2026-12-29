import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/marketing/page-shell';
import { marketingMetadata } from '@/components/marketing/page-metadata';
import { ROUTES } from '@/components/marketing/routes';
import { CallbackSection } from '@/components/marketing/sections/cta';
import { ProductTabsSection } from '@/components/marketing/sections/products';

export const metadata: Metadata = marketingMetadata({
  path: '/products',
  title: 'Digital Tools for Community Organisations and Institutions',
  description:
    'An integrated family of digital tools for organisational finance, membership, communication, fundraising workflows and institutional programme management.',
});

/** The Finanza service.html layout: product tabs, then the call-back form. */
export default function ProductsPage() {
  return (
    <PageShell
      title="Products"
      description="Bookkeeping, SMS, fundraising and multi-group reporting."
      layout="sections"
    >
      <ProductTabsSection />
      <p className="-mt-8 mb-4 text-center text-finanza-text">
        Bookkeeper and Chama Reminder are one monthly price for the whole group, paid by M-Pesa.{' '}
        <Link href={ROUTES.pricing} className="font-medium text-brand-500 hover:text-brand-700">
          Compare plans →
        </Link>
      </p>
      <section className="mx-auto max-w-3xl px-6 py-12 text-center">
        <h2 className="text-3xl font-semibold">Welfare Yetu</h2>
        <p className="my-4">
          Run a dedicated welfare fund. Track confirmed contributions, nominate family members and see how much remains
          available after approvals.
        </p>
        <Link className="font-semibold text-brand-600 underline" href="/welfare-yetu">
          Explore Welfare Yetu →
        </Link>
      </section>
      <CallbackSection />
    </PageShell>
  );
}
