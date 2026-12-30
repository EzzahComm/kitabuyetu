import { pool } from '@/lib/db';

it('persists matching and differing GL checks while rejecting unknown types', async () => {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const insert = (type: string, mismatches: number) =>
      db.query(
        "INSERT INTO mpesa_reconciliations(reconciliation_type,status,mismatches_found) VALUES ($1,'completed',$2) RETURNING mismatches_found",
        [type, mismatches],
      );
    for (const n of [0, 1]) expect((await insert('gl_cash_mismatch', n)).rows[0].mismatches_found).toBe(n);
    await expect(insert('unknown', 0)).rejects.toMatchObject({ code: '23514' });
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
});
