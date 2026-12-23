import { Website } from '@/components/enterprise/website';
import { notFound } from 'next/navigation';

import { publicEntry } from '@/lib/services/enterprise-domains';
import { PortalMark } from '@/components/enterprise/brand';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: { absolute: 'Staff portal' },
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
  description: null,
};
export default async function Entry({ searchParams }: { searchParams: Promise<{ domain?: string }> }) {
  const { domain: host } = await searchParams;
  if (typeof host !== 'string') notFound();
  const entry = await publicEntry(host);
  if (!entry) notFound();
  const { brand, site } = entry;
  const origin = new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://www.kitabuyetu.co.ke');
  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') notFound();
  if (site)
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
        <div className="mx-auto max-w-4xl space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <PortalMark brand={brand} />
            <a className="text-sm underline" href={origin.origin + '/enterprise-access/' + host}>
              Staff sign-in →
            </a>
          </header>
          <Website site={site} color={brand.primaryColor} origin={origin.origin} now={entry.now} />
        </div>
      </main>
    );
  const color = brand.primaryColor ?? '#085f3f';
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-5">
      <section
        className="w-full max-w-md space-y-6 rounded-2xl border-t-4 bg-white p-8 text-slate-900 shadow-lg"
        style={{ borderTopColor: color }}
      >
        <h1 className="text-xl">
          <PortalMark brand={brand} />
        </h1>
        <p>Welcome to your staff portal.</p>
        <a
          className="block rounded-lg bg-slate-900 px-4 py-3 text-center font-semibold text-white"
          href={origin.origin + '/enterprise-access/' + host}
        >
          Continue to sign in →
        </a>
        <p className="text-sm text-slate-600">Sign-in opens on {origin.hostname}.</p>
      </section>
    </main>
  );
}
