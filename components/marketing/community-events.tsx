import { CommerceUpdates } from './commerce-updates';
import Image from 'next/image';
import Link from 'next/link';
import { CalendarDays, ArrowRight } from 'lucide-react';
import {
  eventClock,
  eventGroups,
  eventState,
  registrationDeadline,
  registrationOpen,
  type CommunityEvent,
} from '@/lib/cms/community';
import { getCommunityEvents, urlForImage } from '@/lib/cms/sanity';
import { FinanzaSection, btnOutline } from './finanza';

const format = new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Nairobi',
});

export function RegistrationStatus({ event, now }: { event: CommunityEvent; now: number }) {
  if (event.status !== 'Scheduled' || now >= Date.parse(event.endsAt)) return null;
  if (event.soldOut) return <p className="font-semibold">Sold out</p>;
  if (!event.registrationUrl && !event.ticketPriceKes) return null;
  const deadline = new Date(registrationDeadline(event));
  return (
    <p className="text-sm font-semibold text-brand-700">
      {event.ticketPriceKes && <>KES {event.ticketPriceKes.toLocaleString('en-KE')} per ticket · </>}
      {!event.registrationUrl && now < deadline.getTime() ? (
        'Ticket sales coming soon'
      ) : registrationOpen(event, now) ? (
        <>
          Registration closes <time dateTime={deadline.toISOString()}>{format.format(deadline)} EAT</time>
        </>
      ) : (
        'Registration closed'
      )}
    </p>
  );
}

export function EventTime({ event: e }: { event: CommunityEvent }) {
  return (
    <p className="text-sm text-finanza-text">
      {format.formatRange(new Date(e.startsAt), new Date(e.endsAt))} EAT · {e.venue}
    </p>
  );
}
function EventCard({ event: e, now }: { event: CommunityEvent; now: number }) {
  const src = urlForImage(e.banner ?? null);
  const state = eventState(e, now);
  return (
    <Link
      href={`/events/${e.slug}`}
      className="flex items-center gap-4 rounded-xl border border-brand-100 bg-white p-4 transition hover:border-brand-500"
    >
      {src ? (
        <Image
          src={src}
          alt=""
          width={112}
          height={112}
          className="hidden aspect-square w-24 rounded-lg object-cover sm:block"
        />
      ) : (
        <CalendarDays aria-hidden className="hidden size-10 shrink-0 text-brand-500 sm:block" />
      )}
      <div className="min-w-0 flex-1 wrap-anywhere">
        <span className="text-xs font-semibold uppercase tracking-wide text-brand-700">
          {state} · {e.kind}
        </span>
        <h3 className="my-1 font-display text-xl font-bold text-finanza-dark">{e.title}</h3>
        <EventTime event={e} />
        <RegistrationStatus event={e} now={now} />
        {state === 'Past' && e.replayUrl && (
          <span className="text-sm font-semibold text-brand-700">Replay available</span>
        )}
      </div>
      <ArrowRight aria-hidden className="size-5 shrink-0 text-brand-600" />
    </Link>
  );
}

export async function EventsSection({ home = false }: { home?: boolean }) {
  const events = await getCommunityEvents({ home });
  const now = eventClock();
  const { current, past, changes, featured } = eventGroups(events ?? [], now);
  if (home && !featured && !past.length && !changes.length) return null;
  const groups = [
    { title: 'Upcoming and ongoing', list: home ? (featured ? [featured] : []) : current },
    { title: 'Past events', list: home ? past.slice(0, 2) : past },
    { title: 'Schedule changes', list: home ? [] : changes },
  ];
  return (
    <FinanzaSection id="events" className="py-10 lg:py-12">
      {home && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display text-3xl font-bold text-finanza-dark">Events and webinars</h2>
          <Link href="/events" className={btnOutline}>
            All events
          </Link>
        </div>
      )}
      {!events ? (
        <p role="status">Events are temporarily unavailable. Please try again later.</p>
      ) : !events.length ? (
        <p>
          No events have been announced yet.{' '}
          <Link href="/resources" className="underline">
            Browse guides
          </Link>
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {groups.map(
            ({ title, list }) =>
              list.length > 0 && (
                <div key={title} className="space-y-3">
                  <h2 className="font-display text-xl font-semibold text-finanza-dark">{title}</h2>
                  {list.map((e) => (
                    <EventCard key={e.slug} event={e} now={now} />
                  ))}
                </div>
              ),
          )}
        </div>
      )}
      {!home && <CommerceUpdates source="events" preview={!!events && !current.length} />}
      {home && changes.length > 0 && (
        <Link href="/events" className="mt-4 inline-block underline">
          See schedule changes
        </Link>
      )}
    </FinanzaSection>
  );
}
