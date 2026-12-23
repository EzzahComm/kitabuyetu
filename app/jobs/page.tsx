import { PageShell } from '@/components/marketing/page-shell';
import { Container } from '@/components/marketing/primitives';
import { marketingMetadata } from '@/components/marketing/page-metadata';
import { CareersOpenings, type BoardJob } from '@/components/marketing/careers-openings';
import { openVacancies } from '@/lib/services/hr-vacancies';
import { publicNotices } from '@/lib/services/opportunity-review';
import { noticeDate, noticeDeadline } from '@/lib/opportunity-review';

export const dynamic = 'force-dynamic';
const description =
  'Search open roles at Kitabu Yetu and other employers. Check the source and closing date before you apply.';
export const metadata = marketingMetadata({ path: '/jobs', title: 'Jobs board', description });

export default async function Jobs() {
  const [internal, listings] = await Promise.all([
    openVacancies().catch(() => null),
    publicNotices('job').catch(() => null),
  ]);
  const jobs: BoardJob[] = [
    ...(internal ?? []).map(({ title, slug, summary, postedAt, employmentType, department, location }) => ({
      title,
      slug,
      summary,
      postedAt,
      employmentType,
      department,
      location,
      employer: 'Kitabu Yetu',
    })),
    ...(listings ?? []).map((i) => ({
      title: i.title,
      slug: i.id,
      href: '/opportunities/job/' + i.id,
      summary: i.summary,
      postedAt: new Date(i.reviewed_at).toISOString(),
      employer: i.issuer,
      department: i.job_department || 'Not specified',
      employmentType: i.employment_type || 'Not specified',
      location: i.location,
      checked: noticeDate(i.reviewed_at),
      deadline: noticeDeadline(i),
    })),
  ];
  return (
    <PageShell
      title="Jobs board"
      description={description}
      crumbs={[{ label: 'Opportunities', href: '/opportunities' }]}
      layout="sections"
    >
      <Container className="py-12">
        {!internal && <p>Kitabu Yetu vacancies are temporarily unavailable.</p>}
        {!listings && <p>External jobs are temporarily unavailable.</p>}
        {(jobs.length > 0 || (internal && listings)) && <CareersOpenings jobs={jobs} board />}
      </Container>
    </PageShell>
  );
}
