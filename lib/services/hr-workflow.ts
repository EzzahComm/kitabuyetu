import { withAdminDb } from '@/lib/db';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/utils/errors';
import type { HrActionInput } from '@/lib/validators/hr-workflow';

export async function applicationAction(actor: string, id: string, input: HrActionInput) {
  return withAdminDb(async (db) => {
    const current = await db.query('SELECT stage,owner_id FROM job_applications WHERE id=$1 FOR UPDATE', [id]);
    if (!current.rowCount) throw new NotFoundError('Application');
    const stage = current.rows[0].stage;
    let detail: Record<string, string | null> = {};
    if (input.action === 'assign') {
      if (input.ownerId) {
        const member = await db.query(
          `SELECT 1 FROM members m WHERE m.id=$1 AND m.is_active AND
          (m.platform_role='super_admin' OR (m.platform_role='support' AND EXISTS(
          SELECT 1 FROM hr_reviewer_grants g JOIN hr_employees e USING(member_id)
          WHERE g.member_id=m.id AND e.employment_status='active')))`,
          [input.ownerId],
        );
        if (!member.rowCount) throw new ValidationError('Choose an active HR reviewer.');
      }
      await db.query(
        "UPDATE job_applications SET owner_id=$2,next_action=nullif($3,''), updated_at=now() WHERE id=$1",
        [id, input.ownerId, input.nextAction],
      );
      detail = { owner_id: input.ownerId, previous_owner: current.rows[0].owner_id };
    } else if (input.action === 'approve') {
      if (
        (input.kind === 'backlog' && !['applied', 'screening'].includes(stage)) ||
        (input.kind !== 'backlog' && stage !== input.kind)
      )
        throw new ConflictError('Refresh the application before approving a stage message.');
      await db.query(
        `INSERT INTO hr_mail_outbox(kind,application_id,approved_by,expected_stage,dedup_key)
        VALUES ($2,$1::uuid,$3,$4,$2::text||':'||$1::text) ON CONFLICT(dedup_key) DO NOTHING`,
        [id, input.kind, actor, stage],
      );
      detail = { kind: input.kind };
    } else if (input.action === 'replay') {
      const updated = await db.query(
        `UPDATE hr_mail_outbox SET status='queued',attempts=0,available_at=now(),
        replay_at=now(),failure_code=NULL,updated_at=now() WHERE id=$1 AND (application_id=$2 OR (kind='onboarding_reminder' AND employee_id=(SELECT hired_employee_id FROM job_applications WHERE id=$2)))
        AND status IN ('failed','needs_review') AND failure_code IS DISTINCT FROM 'suppressed'`,
        [input.mailId, id],
      );
      if (!updated.rowCount) throw new ConflictError('This message cannot be replayed.');
      detail = { mail_id: input.mailId };
    }
    await db.query(
      `INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,new_values)
      VALUES ($1,$2,'job_application',$3,$4)`,
      [actor, 'job_application.' + input.action, id, JSON.stringify(detail)],
    );
    return { saved: true };
  });
}

export async function workflowOverview() {
  return withAdminDb(async (db) => {
    const roles = await db.query<{ job_slug: string; job_title: string }>(
      'SELECT job_slug,max(job_title) AS job_title FROM job_applications GROUP BY job_slug ORDER BY max(job_title)',
    );
    const reviewers = await db.query<{
      id: string;
      name: string;
    }>(`SELECT m.id, concat_ws(' ',m.first_name,m.last_name) AS name
      FROM members m WHERE m.is_active AND (m.platform_role='super_admin' OR (m.platform_role='support' AND EXISTS(
        SELECT 1 FROM hr_reviewer_grants g JOIN hr_employees e USING(member_id) WHERE g.member_id=m.id AND e.employment_status='active')))
      ORDER BY name`);
    const health = await db.query<{
      pending: number;
      oldest: number;
      retries: number;
      failed: number;
      bounces: number;
      review: number;
    }>(`SELECT
      count(*) FILTER(WHERE status='queued' AND available_at<=now())::int pending,
      coalesce(extract(epoch FROM now()-min(available_at) FILTER(WHERE status='queued' AND available_at<=now()))/60,0)::int oldest,
      count(*) FILTER(WHERE status='queued' AND attempts>0)::int retries,count(*) FILTER(WHERE status='failed')::int failed,
      count(*) FILTER(WHERE status='bounced')::int bounces,count(*) FILTER(WHERE status='needs_review')::int review FROM hr_mail_outbox`);
    const pauses = await db.query<{ route: string; reason: string }>(
      'SELECT route,reason FROM hr_mail_pauses ORDER BY route',
    );
    const rules = await db.query<{
      job_slug: string;
      intake_open: boolean;
      cv_required: boolean;
      manager_id: string | null;
    }>(
      `SELECT r.*,v.employee_id AS manager_id FROM hr_vacancy_rules r LEFT JOIN hr_vacancy_managers v USING(job_slug) ORDER BY job_slug`,
    );
    return {
      counts: (
        await db.query<{ job_slug: string; stage: string; n: number }>(
          'SELECT job_slug,stage,count(*)::int n FROM job_applications GROUP BY job_slug,stage',
        )
      ).rows,
      issues: (
        await db.query<{
          id: string;
          kind: string;
          status: string;
          failure_code: string | null;
          application_id: string | null;
        }>(`SELECT o.id,o.kind,o.status,o.failure_code,coalesce(o.application_id,a.id) application_id
        FROM hr_mail_outbox o LEFT JOIN job_applications a ON o.application_id IS NULL AND a.hired_employee_id=o.employee_id
        WHERE o.status IN ('failed','bounced','needs_review') ORDER BY o.updated_at DESC LIMIT 25`)
      ).rows,
      rules: rules.rows,
      roles: roles.rows,
      reviewers: reviewers.rows,
      health: health.rows[0],
      pauses: pauses.rows,
      mode: process.env.HR_MAIL_MODE ?? 'off',
    };
  });
}

export async function resumeHrRoute(actor: string, route: 'careers' | 'hr') {
  return withAdminDb(async (db) => {
    const cleared = await db.query('DELETE FROM hr_mail_pauses WHERE route=$1 RETURNING reason', [route]);
    if (cleared.rowCount)
      await db.query(
        `INSERT INTO audit_logs(actor_id,action,resource_type,new_values)
      VALUES($1,'hr_mail.resume','hr_mail_route',jsonb_build_object('route',$2::text,'previous_reason',$3::text))`,
        [actor, route, cleared.rows[0].reason],
      );
    return { saved: true };
  });
}
