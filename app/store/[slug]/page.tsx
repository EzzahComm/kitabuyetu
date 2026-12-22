import Image from 'next/image';

import { cache } from 'react';
import { notFound } from 'next/navigation';
import { CONTACT, whatsappHref } from '@/components/marketing/routes';
import { getStoreProducts, urlForImage } from '@/lib/cms/sanity';
import { PageShell } from '@/components/marketing/page-shell';
import { FinanzaSection, btnPrimary } from '@/components/marketing/finanza';
import { marketingMetadata } from '@/components/marketing/page-metadata';
type Props = { params: Promise<{ slug: string }> };
const find = cache(async (slug: string) => {
  const products = await getStoreProducts(slug);
  if (!products) throw Error('Store unavailable');
  return products.find((p) => p.slug === slug) ?? notFound();
});
export async function generateMetadata({ params }: Props) {
  const p = await find((await params).slug);
  return marketingMetadata({
    path: '/store/' + p.slug,
    title: p.title,
    description: p.description,
    image: urlForImage(p.photo),
  });
}
export default async function ProductPage({ params }: Props) {
  const p = await find((await params).slug);
  return (
    <PageShell title={p.title} layout="sections" crumbs={[{ href: '/store', label: 'Store' }]}>
      <FinanzaSection>
        <div className="grid items-start gap-8 lg:grid-cols-2">
          <Image
            src={urlForImage(p.photo)!}
            alt={p.title}
            width={640}
            height={640}
            className="aspect-square w-full rounded-xl bg-brand-50 object-contain"
          />
          <div className="space-y-5">
            <p>{p.description}</p>
            <h2 className="font-display text-xl font-semibold">Choose an option</h2>
            {p.variants.map((v) => {
              const message = `Hello Kitabu Yetu, I’d like to order ${p.title} (${v.label}), listed at KES ${v.priceKes.toLocaleString('en-KE')}. Please confirm availability, delivery and the total. Reference: ${p.slug}`;
              return (
                <div key={v.label} className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
                  <strong>
                    {v.label} · KES {v.priceKes.toLocaleString('en-KE')}
                  </strong>
                  {v.inStock && v.checkoutUrl && (
                    <a
                      className={btnPrimary}
                      href={v.checkoutUrl}
                      aria-label={'Buy ' + v.label + ' via ' + new URL(v.checkoutUrl).hostname}
                    >
                      Buy now · {new URL(v.checkoutUrl).hostname}
                    </a>
                  )}
                  {v.inStock ? (
                    <a
                      href={whatsappHref(CONTACT.phones[0], message)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={btnPrimary}
                      aria-label={'Enquire on WhatsApp about ' + v.label}
                    >
                      Enquire on WhatsApp
                    </a>
                  ) : (
                    <span>Sold out</span>
                  )}
                </div>
              );
            })}
            <p className="text-sm text-finanza-text">
              {p.variants.some((v) => v.inStock && v.checkoutUrl) &&
                'Review the item, delivery charge and total at checkout. Keep your payment confirmation. '}
              WhatsApp enquiries do not reserve stock or take payment.
            </p>
            <h2 className="font-display text-xl font-semibold">Delivery and returns</h2>
            <p>{p.delivery}</p>
          </div>
        </div>
      </FinanzaSection>
    </PageShell>
  );
}
