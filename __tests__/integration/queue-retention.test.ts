import { pool } from '@/lib/db';
import { pruneOldJobs, pruneOldJobLogs } from '@/lib/jobs/db';

it('drains bounded batches without changing immutable reminders, exports or diagnostic evidence', async () => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(`
 CREATE TEMP TABLE job_queue(id int primary key,type text default 'system_health_check',status text default 'completed',updated_at timestamptz default now()-interval '31 days') ON COMMIT DROP;
 CREATE TEMP TABLE reminder_dispatch_log(job_execution_id int references job_queue on delete set null,status text,id uuid default gen_random_uuid()) ON COMMIT DROP;
 CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON reminder_dispatch_log FOR EACH ROW EXECUTE FUNCTION public.reminder_dispatch_log_immutable();
 CREATE TEMP TABLE organization_report_exports(job_id int references job_queue on delete set null) ON COMMIT DROP;
 CREATE TEMP TABLE job_logs(id int primary key,job_id int references job_queue on delete cascade,status text,created_at timestamptz default now()-interval '9 days') ON COMMIT DROP;
 INSERT INTO job_queue(id) SELECT generate_series(1,510);
 INSERT INTO reminder_dispatch_log(job_execution_id,status) VALUES (1,'sent'),(2,'suppressed'),(3,'pending');
 INSERT INTO organization_report_exports VALUES(4);
 UPDATE job_queue SET status='failed' WHERE id=5;
 UPDATE job_queue SET type='billing_document' WHERE id=6;
 UPDATE job_queue SET updated_at=now() WHERE id=7;
 INSERT INTO job_logs(id,job_id,status) VALUES(1,8,'retried'),(2,8,'failed');
 UPDATE job_queue SET status='processing' WHERE id=9;
 INSERT INTO job_logs(id,job_id,status) SELECT generate_series(3,1003),7,'completed';
 `);
    await db.query('SAVEPOINT original');
    await expect(db.query('DELETE FROM job_queue WHERE id=1')).rejects.toThrow(/already terminal/);
    await db.query('ROLLBACK TO SAVEPOINT original');
    expect(await pruneOldJobs(30, db)).toBe(500);
    expect(await pruneOldJobs(30, db)).toBe(1);
    expect(await pruneOldJobs(30, db)).toBe(0);
    expect(await pruneOldJobLogs(7, db)).toBe(1000);
    expect(await pruneOldJobLogs(7, db)).toBe(1);
    expect((await db.query('select count(*) from job_logs')).rows[0].count).toBe('2');
    expect((await db.query('select array_agg(id order by id) ids from job_queue')).rows[0].ids).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
});
