'use client';
import { useQuery } from '@tanstack/react-query';
import { adminApi } from '@/lib/api/client';
import type { DomainRecord } from '@/lib/enterprise-host';
import { schedule, type SiteState } from '@/lib/enterprise-site';
import { Card } from '@/components/ui/card';

export function SiteDashboard({ state }: { state: SiteState }) {
  const domains = useQuery({
    queryKey: ['enterprise', 'domains', state.organizationId],
    queryFn: () => adminApi.get<DomainRecord[]>('/organization/domains'),
  });
  const active = domains.data?.find((d) => d.status === 'verified');
  const published = state.published;
  const products = published?.products ?? [];
  const { upcoming, past } = schedule(published?.events ?? [], new Date().getTime());
  return (
    <Card className="max-w-3xl space-y-4 p-5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-lg">Website overview</h2>
        {active ? (
          <a className="underline break-all" href={'https://' + active.hostname} target="_blank" rel="noreferrer">
            {active.hostname} ↗
          </a>
        ) : (
          <span>
            {domains.isLoading ? 'Checking address…' : domains.isError ? 'Address unavailable' : 'No verified address'}
          </span>
        )}
      </div>
      <p>
        {state.live ? 'Published' : 'Unpublished'}
        {state.live && state.changed ? ' · Draft changes pending' : ''} · Revision {state.revision}
        {state.updatedAt && ' · Last saved ' + new Date(state.updatedAt).toLocaleString('en-KE')}
      </p>
      <h3 className="font-semibold">Published content</h3>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries({
          'Upcoming / ongoing': upcoming.length,
          'Past events': past.length,
          Products: products.length,
          Unavailable: products.filter((p) => !p.available).length,
        }).map(([label, value]) => (
          <div className="rounded-lg bg-muted p-3" key={label}>
            <dt>{label}</dt>
            <dd className="text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {products.length > 0 && (
        <p>
          {published?.whatsapp
            ? 'WhatsApp enquiries · ' + published.whatsapp
            : 'Enquiries off · Add a WhatsApp number to accept enquiries.'}
        </p>
      )}
    </Card>
  );
}
