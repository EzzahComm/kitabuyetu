// Apply only against a Supabase Storage installation. Dry run lists identifiers.
import { pool, withAdminDb } from '../lib/db';
import { getSupabaseAdminClient } from '../lib/supabase/admin-client';
async function main() {
  const apply = process.argv[2] === 'apply';
  const sb = getSupabaseAdminClient(10000);
  if (!sb) throw new Error();
  const pending = await withAdminDb(
    async (db) =>
      (
        await db.query<{ bucket_id: string; name: string }>(
          `SELECT o.bucket_id,o.name FROM storage.objects o WHERE o.bucket_id IN ('resumes','hr-documents')
    AND o.created_at<now()-interval '24 hours'
    AND NOT EXISTS(SELECT 1 FROM job_applications a WHERE o.bucket_id='resumes' AND a.resume_path=o.name)
    AND NOT EXISTS(SELECT 1 FROM hr_employee_documents d WHERE o.bucket_id='hr-documents' AND
       d.employee_id::text||'/'||d.id::text||'.pdf'=o.name)
    ORDER BY o.created_at LIMIT 50`,
        )
      ).rows,
  );
  for (const file of pending) {
    // Limit cleanup to paths issued by these writers.
    if (!/^[0-9a-f-]{36}\/(?:resume|[0-9a-f-]{36})\.pdf$/.test(file.name)) continue;
    if (apply) {
      const result = await sb.storage.from(file.bucket_id).remove([file.name]);
      if (result.error) throw new Error();
    }
    console.log(apply ? 'Removed' : 'Orphan', file.bucket_id, file.name);
  }
}
main()
  .catch(() => {
    console.error('Orphan cleanup unavailable.');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
