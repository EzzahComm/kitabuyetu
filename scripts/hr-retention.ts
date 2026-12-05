// Dry run by default. Only closed, rejected cases are eligible. Require an approved
// retention period and explicit selection of individual reviewed cases for deletion.
import { pool, withAdminDb } from '../lib/db';
import { getSupabaseAdminClient } from '../lib/supabase/admin-client';
import { z } from 'zod/v3';
async function main() {
  const days = Number(process.env.HR_REJECTED_RETENTION_DAYS);
  if (!Number.isSafeInteger(days) || days < 1) throw new Error('Set an approved retention period.');
  const [mode, id] = process.argv.slice(2);
  if (mode === 'purge' && !z.string().uuid().safeParse(id).success) throw new Error('Select one reviewed application.');
  const sb = getSupabaseAdminClient(10000);
  const docs = await withAdminDb(async (db) => {
    const rows = await db.query(
      `SELECT id,resume_path FROM job_applications a WHERE stage='rejected' AND updated_at<now()-$1::int * interval '1 day'
     AND ($2::uuid IS NULL OR id=$2) AND NOT EXISTS(SELECT 1 FROM hr_mail_outbox o WHERE o.application_id=a.id
     AND o.status IN ('sending','queued','needs_review')) ORDER BY updated_at LIMIT 25 FOR UPDATE OF a SKIP LOCKED`,
      [days, mode === 'purge' ? id : null],
    );
    if (mode !== 'purge') return rows.rows.map((r) => r.id);
    for (const row of rows.rows) {
      if (row.resume_path) {
        if (!sb) throw new Error();
        const removed = await sb.storage.from('resumes').remove([row.resume_path]);
        if (removed.error) throw new Error();
      }
      await db.query('DELETE FROM job_applications WHERE id=$1', [row.id]);
      await db.query(
        "INSERT INTO audit_logs(action,resource_type,resource_id) VALUES('job_application.retention','job_application',$1)",
        [id],
      );
    }
    return rows.rows.map((r) => r.id);
  });
  console.log(mode === 'purge' ? 'Purged' : 'Eligible for review', docs);
}
main()
  .catch(() => {
    console.error('Retention operation unavailable. Verify policy, arguments and storage.');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
