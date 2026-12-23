import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Website } from '@/components/enterprise/website';
import { publicGroupWebsite, recordWebsiteView } from '@/lib/services/group-websites';
import { websiteSlug } from '@/lib/group-website';

export const dynamic = 'force-dynamic';
export default async function ClientSite({ params }: { params: Promise<{ slug: string }> }) {
  const slug = websiteSlug.safeParse((await params).slug);
  if (!slug.success) notFound();
  const entry = await publicGroupWebsite(slug.data);
  if (!entry) notFound();
  await recordWebsiteView(entry.id).catch(() => undefined);
  const origin = new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://www.kitabuyetu.co.ke').origin;
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <strong>{entry.name}</strong>
        <Link prefetch={false} className="text-sm underline" href="/website-manager">
          Website manager
        </Link>
      </header>
      <Website site={entry.site} color={null} origin={origin} now={entry.now} />
    </main>
  );
}
