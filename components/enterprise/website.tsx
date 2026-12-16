'use client';
import { accent } from './brand';
import { schedule, type Site } from '@/lib/enterprise-site';
const date = new Intl.DateTimeFormat('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
export function Website({
  site,
  color,
  origin,
  now,
}: {
  site: Site;
  color: string | null;
  origin?: string;
  now: number;
}) {
  const { upcoming, past } = schedule(site.events, now);
  function button(label: string, url: string) {
    const style = 'inline-block rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white';
    return origin ? (
      <a className={style} href={url} rel="noreferrer">
        {label} ↗
      </a>
    ) : (
      <span className={style}>{label} ↗</span>
    );
  }
  return (
    <div className="space-y-7 break-words text-slate-900">
      <section className="space-y-3 rounded-2xl p-6 md:p-9" style={accent(color)}>
        <h1 className="text-3xl font-bold">{site.headline}</h1>
        {site.intro && <p className="max-w-xl">{site.intro}</p>}
        {site.campaign && button('Support this campaign', (origin ?? '') + '/fundraise/' + site.campaign)}
      </section>
      {[upcoming, past].map(
        (events, i) =>
          events.length > 0 && (
            <section key={i} className="space-y-3">
              <h2 className="text-xl font-semibold">{i ? 'Past events' : 'Upcoming & ongoing events'}</h2>
              <div className={site.layout === 'cards' ? 'grid gap-4 sm:grid-cols-2' : 'grid gap-3'}>
                {events.map((e, j) => {
                  const url = i ? e.replay : e.url;
                  return (
                    <article className="min-w-0 space-y-2 rounded-xl border bg-white p-5" key={j}>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        {e.kind}
                        {!i && Date.parse(e.start) <= now ? ' · In progress' : ''}
                      </p>
                      <h3 className="text-lg font-semibold">{e.title}</h3>
                      <p className="text-sm">{date.formatRange(new Date(e.start), new Date(e.end))} EAT</p>
                      {e.venue && <p className="text-sm text-slate-600">{e.venue}</p>}
                      {url && (
                        <div>
                          {button(i ? 'View recap' : e.action, url)}
                          <p className="mt-1 text-xs text-slate-500">{new URL(url).hostname}</p>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ),
      )}
    </div>
  );
}
