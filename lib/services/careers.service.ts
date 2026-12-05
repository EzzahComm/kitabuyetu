/**
 * Job applications (Phase 12 groundwork). Platform-level, same as
 * hr_employees/newsletter_subscribers — Kitabu Yetu's own hiring pipeline,
 * not a multi-tenant job board.
 *
 * Job POSTING content stays in Sanity (kitabuyetu-studio/); this only
 * tracks candidates who applied. job_slug is a soft reference to a Sanity
 * job document — see migration 199's header for why that can't be a real FK.
 */

import { PoolClient } from 'pg';
import { withAdminDb } from '@/lib/db';
import { NotFoundError, ValidationError, ConflictError, ServiceUnavailableError } from '@/lib/utils/errors';
import { seedOnboardingTasks, scheduleOnboardingReminders } from './hr-onboarding.service';
import { createEmployeeWith } from './hr.service';
import type { Employee } from './hr.service';
import { uploadResume, createResumeSignedUrl } from '@/lib/supabase/resume-storage';
import type {
  SubmitApplicationInput,
  UpdateApplicationStageInput,
  HireApplicantInput,
} from '@/lib/validators/careers.schema';

export type ApplicationStage = 'applied' | 'screening' | 'interview' | 'offer' | 'hired' | 'rejected';

export interface JobApplication {
  id: string;
  job_slug: string;
  job_title: string;
  applicant_name: string;
  applicant_email: string;
  applicant_phone: string | null;
  cover_note: string | null;
  resume_path: string | null;
  stage: ApplicationStage;
  owner_id: string | null;
  next_action: string | null;
  resume_review_status: 'quarantined' | 'cleared' | 'rejected' | null;
  stage_notes: string | null;
  source: string;
  hired_employee_id: string | null;
  reviewed_by: string | null;
  created_at: Date;
  updated_at: Date;
}

async function logCareersAudit(
  db: PoolClient,
  actorId: string | null,
  action: string,
  applicationId: string,
  oldValues: unknown,
  newValues: unknown,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (actor_id, action, resource_type, resource_id, old_values, new_values)
     VALUES ($1, $2, 'job_application', $3, $4, $5)`,
    [
      actorId,
      action,
      applicationId,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
    ],
  );
}

/**
 * A public visitor submitting an application has no `members` row and
 * therefore no actor to attribute the audit entry to — actor_id is NULL,
 * same convention as any other system/anonymous-originated audit row
 * elsewhere in this codebase.
 */
export async function submitApplication(data: SubmitApplicationInput, resume?: Buffer): Promise<JobApplication> {
  return withAdminDb(async (db) => {
    // Serialize concurrent submissions even when neither request can see an existing row yet.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_array($1::text,$2::text)::text,0))', [
      data.jobSlug,
      data.applicantEmail.toLowerCase(),
    ]);
    const existing = await db.query<JobApplication>(
      'SELECT * FROM job_applications WHERE job_slug=$1 AND lower(applicant_email)=lower($2) ORDER BY created_at LIMIT 1',
      [data.jobSlug, data.applicantEmail],
    );
    if (existing.rows.length) return existing.rows[0];
    const { rows } = await db.query<JobApplication>(
      `INSERT INTO job_applications (job_slug, job_title, applicant_name, applicant_email, applicant_phone, cover_note)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        data.jobSlug,
        data.jobTitle,
        data.applicantName,
        data.applicantEmail,
        data.applicantPhone ?? null,
        data.coverNote ?? null,
      ],
    );
    let application = rows[0];

    if (resume) {
      const path = `${application.id}/resume.pdf`;
      try {
        await uploadResume(path, resume, 'application/pdf');
      } catch {
        throw new ServiceUnavailableError('CV storage is temporarily unavailable. Please try again.');
      }
      const updated = await db.query<JobApplication>(
        "UPDATE job_applications SET resume_path=$2, resume_review_status='quarantined' WHERE id=$1 RETURNING *",
        [application.id, path],
      );
      application = updated.rows[0];
    }
    await db.query(
      `INSERT INTO hr_mail_outbox (kind, dedup_key, application_id)
       VALUES ('application_receipt', 'receipt:' || $1::text, $1::uuid) ON CONFLICT (dedup_key) DO NOTHING`,
      [application.id],
    );
    await logCareersAudit(db, null, 'job_application.submit', application.id, null, { stage: 'applied' });
    return application;
  });
}

export async function listApplications(filters?: { jobSlug?: string; stage?: ApplicationStage; page?: number }) {
  return withAdminDb(async (db) => {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters?.jobSlug) {
      params.push(filters.jobSlug);
      conditions.push(`job_slug = $${params.length}`);
    }
    if (filters?.stage) {
      params.push(filters.stage);
      conditions.push(`stage = $${params.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await db.query<
      Pick<
        JobApplication,
        | 'id'
        | 'job_slug'
        | 'job_title'
        | 'stage'
        | 'applicant_name'
        | 'applicant_email'
        | 'created_at'
        | 'owner_id'
        | 'next_action'
      > & { age_days: number }
    >(
      `SELECT id,job_slug,job_title,stage,applicant_name,applicant_email,created_at,owner_id,next_action,
        greatest(0,floor(extract(epoch FROM now()-created_at)/86400))::int AS age_days FROM job_applications ${where}
        ORDER BY created_at DESC,id LIMIT 50 OFFSET $${params.length + 1}`,
      [...params, 50 * ((filters?.page ?? 1) - 1)],
    );
    return rows;
  });
}

export async function getApplicationById(id: string) {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<JobApplication>(`SELECT * FROM job_applications WHERE id = $1`, [id]);
    if (!rows[0]) return null;
    const history = await db.query<{ action: string; actor: string | null; created_at: Date; stage: string | null }>(
      `SELECT l.action, concat_ws(' ',m.first_name,m.last_name) AS actor,l.created_at,l.new_values->>'stage' AS stage
       FROM audit_logs l LEFT JOIN members m ON m.id=l.actor_id WHERE l.resource_type='job_application' AND l.resource_id=$1
       ORDER BY l.created_at DESC LIMIT 60`,
      [id],
    );
    const mail = await db.query<{
      id: string;
      kind: string;
      status: string;
      failure_code: string | null;
      updated_at: Date;
    }>(
      'SELECT id,kind,status,failure_code,updated_at FROM hr_mail_outbox WHERE application_id=$1 OR employee_id=$2 ORDER BY created_at DESC LIMIT 60',
      [id, rows[0].hired_employee_id],
    );
    return { ...rows[0], history: history.rows, mail: mail.rows };
  });
}

/** A resume's signed URL is minted fresh on every view, never stored — same discipline as report exports. */
export async function getResumeUrl(id: string, actorId: string): Promise<string | null> {
  return withAdminDb(async (db) => {
    const { rows } = await db.query<JobApplication>(
      'SELECT resume_path, resume_review_status FROM job_applications WHERE id=$1 FOR SHARE',
      [id],
    );
    if (!rows[0]?.resume_path || rows[0].resume_review_status !== 'cleared') return null;
    await logCareersAudit(db, actorId, 'job_application.cv_access', id, null, null);
    return createResumeSignedUrl(rows[0].resume_path);
  });
}

export async function updateApplicationStage(
  actorId: string,
  id: string,
  data: UpdateApplicationStageInput,
): Promise<JobApplication> {
  return withAdminDb(async (db) => {
    const { rows: existingRows } = await db.query<JobApplication>(
      `SELECT * FROM job_applications WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingRows.length) throw new NotFoundError('Application', id);
    const before = existingRows[0];
    if (before.stage === 'hired')
      throw new ConflictError('This application is already hired — its stage cannot be changed further');

    const { rows } = await db.query<JobApplication>(
      `UPDATE job_applications
       SET stage = $2, stage_notes = COALESCE($3, stage_notes), reviewed_by = $4, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, data.stage, data.notes ?? null, actorId],
    );
    const application = rows[0];
    await logCareersAudit(
      db,
      actorId,
      'job_application.stage_change',
      id,
      { stage: before.stage },
      { stage: application.stage },
    );
    return application;
  });
}

/**
 * The Phase 11 integration point: hiring a candidate creates a real
 * hr_employees row from their application (name/email carried over,
 * everything else supplied here) and links the two records together.
 */
export async function hireApplicant(
  actorId: string,
  id: string,
  data: HireApplicantInput,
): Promise<{ application: JobApplication; employee: Employee }> {
  return withAdminDb(async (db) => {
    const { rows: existingRows } = await db.query<JobApplication>(
      `SELECT * FROM job_applications WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!existingRows.length) throw new NotFoundError('Application', id);
    const before = existingRows[0];
    if (before.stage === 'hired') {
      const linked = await db.query<Employee>('SELECT * FROM hr_employees WHERE id=$1', [before.hired_employee_id]);
      if (!linked.rows[0]) throw new ConflictError('Review the existing employee link.');
      return { application: before, employee: linked.rows[0] };
    }
    if (before.stage !== 'offer' || !data.acceptanceEvidence?.trim() || !data.managerId || !data.hireDate)
      throw new ValidationError('Record the offer acceptance, manager and start date before confirming hire.');

    const [firstName, ...rest] = before.applicant_name.trim().split(/\s+/);
    const lastName = rest.join(' ') || firstName;

    let employee: Employee;
    if (data.existingEmployeeId) {
      const existing = await db.query<Employee>(
        `SELECT * FROM hr_employees WHERE id=$1 AND lower(email)=lower($2)
        AND employment_status='active' AND manager_id=$3 AND hire_date=$4 AND EXISTS
        (SELECT 1 FROM hr_employees m WHERE m.id=$3 AND m.employment_status='active') FOR UPDATE`,
        [data.existingEmployeeId, before.applicant_email, data.managerId, data.hireDate],
      );
      employee = existing.rows[0];
      if (!employee)
        throw new ConflictError('The employee email, active manager and start date must match the accepted offer.');
      const linked = await db.query('SELECT 1 FROM job_applications WHERE hired_employee_id=$1 LIMIT 1', [employee.id]);
      if (linked.rowCount) throw new ConflictError('This employee already has a hiring application.');
      const tasks = await db.query('SELECT 1 FROM hr_onboarding_tasks WHERE employee_id=$1 LIMIT 1', [employee.id]);
      if (!tasks.rowCount)
        await seedOnboardingTasks(
          db,
          employee.id,
          data.hireDate,
          data.managerId,
          employee.job_title ?? before.job_title,
        );
      await db.query(
        'UPDATE hr_onboarding_tasks SET owner_employee_id=$2 WHERE employee_id=$1 AND owner_employee_id IS NULL',
        [employee.id, data.managerId],
      );
    } else
      employee = await createEmployeeWith(db, actorId, {
        firstName,
        lastName,
        email: before.applicant_email,
        phone: before.applicant_phone ?? undefined,
        department: data.department,
        jobTitle: data.jobTitle ?? before.job_title,
        employmentType: data.employmentType,
        hireDate: data.hireDate,
        managerId: data.managerId,
        notes: `Hired via application for "${before.job_title}" (${before.job_slug}).`,
      });

    const { rows } = await db.query<JobApplication>(
      `UPDATE job_applications
       SET stage = 'hired', hired_employee_id = $2, reviewed_by = $3, acceptance_evidence=$4, accepted_at=now(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, employee.id, actorId, data.acceptanceEvidence],
    );
    const application = rows[0];
    await db.query(
      `INSERT INTO hr_mail_outbox (kind, dedup_key, application_id, employee_id)
       VALUES ('employee_welcome', 'welcome:' || $1::text, $1::uuid, $2) ON CONFLICT (dedup_key) DO NOTHING`,
      [id, employee.id],
    );
    await scheduleOnboardingReminders(db, employee.id);
    await logCareersAudit(
      db,
      actorId,
      'job_application.hire',
      id,
      { stage: before.stage },
      { stage: application.stage },
    );
    return { application, employee };
  });
}
