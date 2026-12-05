import { withAdminDb } from '@/lib/db';
import { getApplicationVacancy, getOpenJobs } from '@/lib/cms/sanity';
import { NotFoundError } from '@/lib/utils/errors';
export async function vacancyRules(slug: string) {
  return withAdminDb(
    async (db) =>
      (
        await db.query<{ intake_open: boolean; cv_required: boolean }>(
          'SELECT intake_open,cv_required FROM hr_vacancy_rules WHERE job_slug=$1',
          [slug],
        )
      ).rows[0],
  );
}
export async function acceptingVacancy(slug: string) {
  const job = await getApplicationVacancy(slug);
  if (!job) return null;
  const rule = await vacancyRules(slug);
  return rule?.intake_open === false ? null : { ...job, cvRequired: job.cvRequired || rule?.cv_required };
}
export async function setVacancyRules(actor: string, slug: string, open: boolean, cv: boolean, manager: string | null) {
  return withAdminDb(async (db) => {
    await db.query(
      `INSERT INTO hr_vacancy_rules(job_slug,intake_open,cv_required) VALUES($1,$2,$3)
      ON CONFLICT(job_slug) DO UPDATE SET intake_open=excluded.intake_open,cv_required=excluded.cv_required`,
      [slug, open, cv],
    );
    await db.query('DELETE FROM hr_vacancy_managers WHERE job_slug=$1', [slug]);
    if (manager) {
      const assigned = await db.query(
        `INSERT INTO hr_vacancy_managers(job_slug,employee_id)
        SELECT $1,id FROM hr_employees WHERE id=$2 AND member_id IS NOT NULL AND employment_status='active'`,
        [slug, manager],
      );
      if (!assigned.rowCount) throw new NotFoundError('Active manager with a linked account');
    }
    await db.query(
      `INSERT INTO audit_logs(actor_id,action,resource_type,new_values)
      VALUES($1,'hr_vacancy.update','hr_vacancy',jsonb_build_object('slug',$2::text,'open',$3::bool,'cv',$4::bool,'manager',$5::uuid))`,
      [actor, slug, open, cv, manager],
    );
    return { saved: true };
  });
}

export async function openVacancies() {
  const jobs = await getOpenJobs();
  if (!jobs.length) return jobs;
  const closed = await withAdminDb((db) =>
    db.query<{ job_slug: string }>(
      'SELECT job_slug FROM hr_vacancy_rules WHERE job_slug=ANY($1::text[]) AND NOT intake_open',
      [jobs.map((j) => j.slug)],
    ),
  )
    .then((result) => result.rows)
    .catch((error: unknown) => {
      // Vercel can build a preview against the previous schema. Sanity remains
      // authoritative for the public listing. Apply still requires the new schema.
      if (error && typeof error === 'object' && 'code' in error && error.code === '42P01') return [];
      throw error;
    });
  const blocked = new Set(closed.map((r) => r.job_slug));
  return jobs.filter((j) => !blocked.has(j.slug));
}
