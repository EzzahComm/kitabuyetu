import { withAdminDb } from '@/lib/db';
import { ForbiddenError, NotFoundError, ServiceUnavailableError } from '@/lib/utils/errors';
import { getSupabaseAdminClient } from '@/lib/supabase/admin-client';

export async function staffWork(actor: string) {
  return withAdminDb(async (db) => {
    const emp = await db.query(
      `SELECT e.id FROM hr_employees e JOIN members m ON e.member_id=m.id
      WHERE e.member_id=$1 AND e.employment_status='active' AND m.is_active`,
      [actor],
    );
    if (!emp.rowCount) throw new ForbiddenError('An active employee account is required.');
    const id = emp.rows[0].id;
    const tasks = await db.query<{
      id: string;
      title: string;
      due_date: string | null;
      overdue: boolean;
      status: string;
      employee: string;
    }>(
      `SELECT t.id,t.title,t.due_date,
      (t.due_date<CURRENT_DATE AND t.status IN ('pending','in_progress')) AS overdue,t.status,concat_ws(' ',e.first_name,e.last_name) AS employee
      FROM hr_onboarding_tasks t JOIN hr_employees e ON e.id=t.employee_id
      WHERE t.employee_id=$1 OR e.manager_id=$1 OR t.owner_employee_id=$1
      ORDER BY overdue DESC NULLS LAST,t.due_date,t.id LIMIT 200`,
      [id],
    );
    const candidates = await db.query<{ id: string; job_title: string; applicant_name: string; stage: string }>(
      `SELECT a.id,a.job_title,a.applicant_name,a.stage
      FROM hr_vacancy_managers v JOIN job_applications a ON a.job_slug=v.job_slug WHERE v.employee_id=$1
      ORDER BY a.created_at DESC LIMIT 100`,
      [id],
    );
    const documents = await db.query<{ id: string; kind: string }>(
      'SELECT id,kind FROM hr_employee_documents WHERE employee_id=$1 AND employee_visible ORDER BY created_at DESC',
      [id],
    );
    return { tasks: tasks.rows, candidates: candidates.rows, documents: documents.rows };
  });
}

export async function employeeDocument(actor: string, id: string, asHr = false) {
  return withAdminDb(async (db) => {
    const row = await db.query(
      `SELECT d.employee_id FROM hr_employee_documents d JOIN hr_employees e ON e.id=d.employee_id
      WHERE d.id=$1 AND ($3 OR (d.employee_visible AND e.member_id=$2 AND e.employment_status='active' AND EXISTS
      (SELECT 1 FROM members m WHERE m.id=$2 AND m.is_active)))`,
      [id, actor, asHr],
    );
    if (!row.rowCount) throw new NotFoundError('Document');
    const sb = getSupabaseAdminClient(10000);
    if (!sb) throw new ServiceUnavailableError();
    const signed = await sb.storage
      .from('hr-documents')
      .createSignedUrl(row.rows[0].employee_id + '/' + id + '.pdf', 300, { download: true });
    if (signed.error || !signed.data?.signedUrl) throw new ServiceUnavailableError();
    await db.query(
      "INSERT INTO audit_logs(actor_id,action,resource_type,resource_id) VALUES($1,'hr_document.read','hr_document',$2)",
      [actor, id],
    );
    return { url: signed.data.signedUrl };
  });
}
