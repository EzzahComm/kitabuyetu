import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageShell } from '@/components/marketing/page-shell';
import { Container } from '@/components/marketing/primitives';
import { btnPrimary } from '@/components/marketing/finanza';
import { SITE_URL } from '@/components/marketing/page-metadata';
import { publicNotices } from '@/lib/services/opportunity-review';
import { noticeDate, noticeDeadline } from '@/lib/opportunity-review';

export const dynamic = 'force-dynamic';

export default async function Detail({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if ((kind !== 'job' && kind !== 'grant') || !z.uuid().safeParse(id).success) notFound();
  const [item] = await publicNotices(kind, id);
  if (!item) notFound();
  const path = '/opportunities/' + kind + '/' + id;
  return (
    <PageShell
      title={item.title}
      description={item.issuer}
      layout="sections"
      crumbs={[
        { label: 'Opportunities', href: '/opportunities' },
        ...(kind === 'job' ? [{ label: 'Jobs', href: '/jobs' }] : []),
      ]}
    >
      <Container className="grid items-start gap-10 py-14 lg:grid-cols-[3fr_2fr]">
        <article className="space-y-5 leading-relaxed text-finanza-text">
          <p className="font-semibold text-brand-700">
            {[kind === 'job' ? 'External job' : 'Grant', item.job_department, item.employment_type, item.location]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="whitespace-pre-line text-xl text-finanza-dark">{item.summary}</p>
          <h2 className="font-display text-xl font-semibold text-finanza-dark">Who can apply</h2>
          <p>{item.audience}</p>
          <a
            className="inline-block text-brand-700 underline"
            href={'https://wa.me/?text=' + encodeURIComponent(item.title + ' ' + SITE_URL + path)}
          >
            Share on WhatsApp
          </a>
        </article>
        <aside className="space-y-5 rounded-2xl border border-brand-100 bg-brand-50 p-6">
          <h2 className="font-display text-2xl font-semibold">
            {item.closes_at && 'Apply by '}
            {noticeDeadline(item)}
          </h2>
          <p>Reviewed {noticeDate(item.reviewed_at)}</p>
          <a className="block break-all text-brand-700 underline" href={item.notice_url}>
            Original notice · {new URL(item.notice_url).hostname} ↗
          </a>
          <p>Confirm the requirements with {item.issuer}. Applications go directly to the provider.</p>
          <a className={btnPrimary} href={item.application_url}>
            Apply on provider site ↗
          </a>
        </aside>
      </Container>
    </PageShell>
  );
}
