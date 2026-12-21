import { createHmac } from 'node:crypto';
import { Client } from 'pg';

export async function deliver(db: Pick<Client, 'query'>, url: string, key: string) {
  if (key.length < 32 || new URL(url).protocol !== 'https:')
    throw new Error('Require HTTPS and a dedicated signing secret');
  if (!(await db.query("SELECT pg_try_advisory_lock(hashtext('finance-notices')) AS locked")).rows[0].locked) return;
  try {
    const { rows } = await db.query(`WITH due AS (
 SELECT id,request_id,batch,
 CASE WHEN action='submit' AND recorded_at <= now()-interval '48 hours' THEN 'escalation'
 WHEN action='submit' AND recorded_at <= now()-interval '24 hours' THEN 'reminder'
 ELSE action END AS kind
 FROM finance_reviews.notices WHERE request_id='FIN-20261216-01'
 AND (action <> 'submit' OR NOT decided))
 SELECT * FROM due WHERE NOT EXISTS (
 SELECT FROM finance_reviews.deliveries d WHERE d.event_id=due.id AND d.kind=due.kind)`);
    let failures = 0;
    for (const { id, request_id, batch, kind } of rows) {
      const payload = JSON.stringify({ eventId: id + '-' + kind, requestId: request_id, batch, kind });
      const timestamp = Date.now();
      const signature = createHmac('sha256', key)
        .update(timestamp + '.' + payload)
        .digest('hex');
      try {
        const result = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload, timestamp, signature }),
        });
        if (result.status !== 204) throw new Error('Unacknowledged');
        await db.query('INSERT INTO finance_reviews.deliveries(event_id,kind) VALUES ($1,$2) ON CONFLICT DO NOTHING', [
          id,
          kind,
        ]);
      } catch {
        failures++;
      }
    }
    if (failures) throw new Error('Finance notice delivery incomplete');
  } finally {
    await db.query("SELECT pg_advisory_unlock(hashtext('finance-notices'))");
  }
}
async function main() {
  const {
    FINANCE_RELAY_DATABASE_URL: connectionString,
    FINANCE_NODE_RED_URL: url,
    FINANCE_NOTICE_SECRET: key,
  } = process.env;
  if (!connectionString || !url || !key) throw new Error('Incomplete relay configuration');
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await deliver(db, url, key);
  } finally {
    await db.end();
  }
}
if (require.main === module && process.env.FINANCE_RELAY === 'enabled') {
  main().catch(() => {
    console.error('Finance relay failed. Check the restricted connection and destination.');
    process.exitCode = 1;
  });
}
