import { EventsSection } from '@/components/marketing/community-events';
import { PageShell } from '@/components/marketing/page-shell';
import { marketingMetadata } from '@/components/marketing/page-metadata';
export const metadata = marketingMetadata({
  path: '/events',
  title: 'Events and webinars',
  description: 'Explore upcoming sessions, past events and replays from Kitabu Yetu.',
});
export default function Events() {
  return (
    <PageShell layout="sections" title="Events and webinars">
      <EventsSection />
    </PageShell>
  );
}
