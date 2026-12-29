import { Pool } from 'pg';
import { readiness, sandboxChecks } from '../lib/welfare/preflight';

function print(checks: Record<string, boolean>) {
  for (const [name, pass] of Object.entries(checks)) process.stdout.write((pass ? 'PASS ' : 'CHECK ') + name + '\n');
  return Object.values(checks).every(Boolean);
}
async function main() {
  if (!print(sandboxChecks(process.env))) {
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, max: 1 });
  try {
    const db = await pool.connect();
    try {
      await db.query('BEGIN READ ONLY');
      await db.query("SET LOCAL statement_timeout='10s'");
      if (!print(await readiness(db, process.env.WELFARE_PILOT_GROUP_ID!))) process.exitCode = 1;
    } finally {
      await db.query('ROLLBACK').finally(() => db.release(true));
    }
  } finally {
    await pool.end();
  }
}
main().catch(() => {
  console.error('CHECK database connectivity, permissions and migrations through 269');
  process.exitCode = 1;
});
