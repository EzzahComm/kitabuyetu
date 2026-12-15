import Image from 'next/image';
import Link from 'next/link';
import { getStoreProducts, urlForImage } from '@/lib/cms/sanity';
import { CONTACT, whatsappHref } from '@/components/marketing/routes';
import { PageShell } from '@/components/marketing/page-shell';
import { FinanzaSection } from '@/components/marketing/finanza';
import { marketingMetadata } from '@/components/marketing/page-metadata';
export const metadata = marketingMetadata({
  path: '/store',
  title: 'Kitabu Yetu Store',
  description: 'Shop Kitabu Yetu merchandise, apparel and accessories.',
});
export default async function Store() {
  const products = await getStoreProducts();
  return (
    <PageShell title="Kitabu Yetu Store" layout="sections">
      <FinanzaSection>
        {!products ? (
          <p role="status">The store is temporarily unavailable. Please try again later.</p>
        ) : !products.length ? (
          <p>
            Merchandise is coming soon.{' '}
            <a
              className="underline"
              href={whatsappHref(
                CONTACT.phones[0],
                'Hello Kitabu Yetu, I’d like to enquire about merchandise for my group.',
              )}
            >
              Enquire on WhatsApp
            </a>
          </p>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {products.map((p) => {
              const available = p.variants.filter((v) => v.inStock);
              return (
                <li key={p.slug}>
                  <Link
                    href={'/store/' + p.slug}
                    className="block overflow-hidden rounded-xl border border-brand-100 hover:border-brand-500"
                  >
                    <Image
                      src={urlForImage(p.photo)!}
                      alt={p.title}
                      width={500}
                      height={500}
                      className="aspect-square w-full bg-brand-50 object-contain"
                    />
                    <div className="p-5">
                      <p className="text-sm text-brand-700">{p.category}</p>
                      <h2 className="my-2 font-display text-xl font-bold">{p.title}</h2>
                      <p>
                        {available.length
                          ? 'From KES ' + Math.min(...available.map((v) => v.priceKes)).toLocaleString('en-KE')
                          : 'Sold out'}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </FinanzaSection>
    </PageShell>
  );
}
