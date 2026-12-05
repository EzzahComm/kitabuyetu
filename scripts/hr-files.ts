// Run in an isolated service environment with current ClamAV definitions.
// No files, credentials or scanner diagnostics are printed.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod/v3';
import { pool, withAdminDb } from '../lib/db';
import { getSupabaseAdminClient } from '../lib/supabase/admin-client';
const max = 5 * 1024 * 1024; // Includes legacy CVs up to 5 MiB.
async function scan(bytes: Buffer) {
  if (bytes.length > max) throw new Error('limit');
  return new Promise<'cleared' | 'rejected'>((resolve, reject) => {
    const child = spawn(
      'clamscan',
      ['--no-summary', '--stdout', '--fail-if-cvd-older-than=3', '--alert-exceeds-max=yes', '-'],
      { stdio: ['pipe', 'ignore', 'ignore'], timeout: 30000 },
    );
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve('cleared') : code === 1 ? resolve('rejected') : reject(new Error('scan_unavailable')),
    );
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
}
async function main() {
  const sb = getSupabaseAdminClient(10000);
  if (!sb) throw new Error('storage');
  const [command, employeeId, kind, file, visibility] = process.argv.slice(2);
  if (command === 'scan-cvs') {
    const docs = await withAdminDb((db) =>
      db.query<{
        id: string;
        resume_path: string;
      }>(`SELECT id,resume_path FROM job_applications WHERE resume_path IS NOT NULL
     AND (resume_review_status IS NULL OR resume_review_status='quarantined') ORDER BY created_at LIMIT 20`),
    );
    let scanned = 0;
    for (const d of docs.rows) {
      const blob = await sb.storage.from('resumes').download(d.resume_path);
      if (blob.error) throw new Error('read_failed');
      const status = blob.data.size > max ? 'rejected' : await scan(Buffer.from(await blob.data.arrayBuffer()));
      await withAdminDb(async (db) => {
        const changed = await db.query(
          `UPDATE job_applications SET resume_review_status=$2 WHERE id=$1 AND resume_path=$3
         AND (resume_review_status IS NULL OR resume_review_status='quarantined')`,
          [d.id, status, d.resume_path],
        );
        if (changed.rowCount)
          await db.query("INSERT INTO audit_logs(action,resource_type,resource_id) VALUES($1,'job_application',$2)", [
            'job_application.cv_' + status,
            d.id,
          ]);
      });
      scanned++;
    }
    console.log('Scanned CVs', scanned);
    return;
  }
  if (
    command !== 'import-document' ||
    !z.string().uuid().safeParse(employeeId).success ||
    !['contract', 'payroll', 'identity'].includes(kind) ||
    !['employee', 'hr'].includes(visibility) ||
    !file
  )
    throw new Error('input');
  if ((await stat(file)).size > max) throw new Error('limit');
  const bytes = await readFile(file);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) || (await scan(bytes)) !== 'cleared')
    throw new Error('file_rejected');
  const id = randomUUID();
  await withAdminDb(async (db) => {
    await db.query('INSERT INTO hr_employee_documents(id,employee_id,kind,employee_visible) VALUES($1,$2,$3,$4)', [
      id,
      employeeId,
      kind,
      visibility === 'employee',
    ]);
    const stored = await sb.storage
      .from('hr-documents')
      .upload(employeeId + '/' + id + '.pdf', bytes, { contentType: 'application/pdf', upsert: false });
    if (stored.error) throw new Error('write_failed');
    await db.query(
      "INSERT INTO audit_logs(action,resource_type,resource_id) VALUES('hr_document.import','hr_document',$1)",
      [id],
    );
  });
  console.log('Stored document', id);
}
main()
  .catch(() => {
    console.error('HR file operation failed. Check arguments, private storage and scanner readiness.');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
