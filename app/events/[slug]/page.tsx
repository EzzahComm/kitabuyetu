import { CONTACT, whatsappHref } from '@/components/marketing/routes';
import { cache } from 'react';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getCommunityEvents, urlForImage } from '@/lib/cms/sanity';
import { eventClock, eventState, registrationOpen } from '@/lib/cms/community';
import { EventTime, RegistrationStatus } from '@/components/marketing/community-events';
import { PageShell } from '@/components/marketing/page-shell';
import { btnPrimary } from '@/components/marketing/finanza';
import { marketingMetadata } from '@/components/marketing/page-metadata';

type Props = { params: Promise<{ slug: string }> };
const find = cache(async (slug: string) => {
  const events = await getCommunityEvents({ slug });
  if (!events) throw Error('Event listings unavailable');
  return events.find((e) => e.slug === slug) ?? notFound();
});
export async function generateMetadata({ params }: Props) {
  const e = await find((await params).slug);
  return marketingMetadata({
    path: '/events/' + e.slug,
    title: e.title,
    description: e.summary,
    image: urlForImage(e.banner ?? null),
  });
}
export default async function EventPage({ params }: Props) {
  const e = await find((await params).slug);
  const now = eventClock(),
    state = eventState(e, now),
    banner = urlForImage(e.banner ?? null);
  return (
    <PageShell title={e.title} crumbs={[{ href: '/events', label: 'Events' }]}>
      <p>
        <strong>
          {state} · {e.kind}
        </strong>{' '}
        · {e.organiser}
      </p>
      <EventTime event={e} />
      {banner && <Image src={banner} alt="" width={960} height={540} className="h-auto rounded-xl" />}
      <p>{e.summary}</p>
      {e.admission && <p>{e.admission}</p>}
      <RegistrationStatus event={e} now={now} />
      {registrationOpen(e, now) && (
        <a className={btnPrimary} href={e.registrationUrl!}>
          {e.ticketPriceKes ? 'Buy tickets' : 'Register now'}
        </a>
      )}
      {e.status === 'Scheduled' && state !== 'Past' && (
        <div>
          {registrationOpen(e, now) && e.ticketPriceKes && (
            <p>
              Review the total and payment terms at {new URL(e.registrationUrl!).hostname}. The organiser handles
              payment and ticket confirmation.
            </p>
          )}
          <a
            className="underline"
            href={whatsappHref(
              CONTACT.phones[0],
              'Hello Kitabu Yetu, I have a question about registration for ' + e.title + ' (' + e.slug + ').',
            )}
          >
            Ask about this event on WhatsApp
          </a>
        </div>
      )}
      {state === 'Past' && (
        <>
          {e.replayUrl && (
            <a href={e.replayUrl} className={btnPrimary}>
              Watch replay
            </a>
          )}
          {e.highlights && <p>{e.highlights}</p>}
          {e.gallery?.map((pic) => (
            <Image
              key={pic.asset._ref}
              alt={pic.alt}
              width={960}
              height={640}
              src={urlForImage(pic)!}
              className="h-auto rounded-xl"
            />
          ))}
        </>
      )}
    </PageShell>
  );
}
