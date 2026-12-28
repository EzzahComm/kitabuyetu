import { env } from '@/lib/env';
import { HEALTH_TRIAGE_FLAG, recordHealthTriage } from '@/lib/notifications/health-triage';
import { rawQuery } from './helpers/db';

it('uses the existing database claim, pause and activity uniqueness; concurrent replays never queue deliveries', async () => {
  const [job] = await rawQuery<{ id: string }>(
    "INSERT INTO job_queue (type, payload, status) VALUES ('system_health_check', '{}'::jsonb, 'processing') RETURNING id",
  );
  const [tenantJob] = await rawQuery<{ id: string }>(
    "INSERT INTO job_queue (type, payload, status) VALUES ('system_health_check', '{\"groupId\":\"fixture-other-tenant\"}'::jsonb, 'processing') RETURNING id",
  );
  const fixture = { ...job, type: 'system_health_check', status: 'processing', attempts: 0, payload: {} } as const;
  const evidence = [
    { check: 'database', status: 'ok' },
    { check: 'job_queue', status: 'failed' },
  ];
  const previous = env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL;
  const key = 'system-health-triage:v1:' + job.id;
  // Fixture only; refuse to overwrite any pre-existing flag.
  let flagCreated = false;
  try {
    env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL = new Date(Date.now() + 60_000).toISOString();
    await expect(recordHealthTriage(fixture, evidence)).resolves.toEqual({ outcome: 'blocked' });
    await rawQuery(
      "INSERT INTO feature_flags (key, name, enabled, applies_to, rollout_pct) VALUES ($1, 'Fixture triage', TRUE, 'group', 100)",
      [HEALTH_TRIAGE_FLAG],
    );
    flagCreated = true;
    await expect(recordHealthTriage(fixture, evidence)).resolves.toEqual({ outcome: 'blocked' });
    await rawQuery("UPDATE feature_flags SET applies_to = 'all' WHERE key = $1", [HEALTH_TRIAGE_FLAG]);
    // Even a caller supplying a forged empty payload cannot obtain a platform
    // receipt for a tenant-scoped job: the gate reads the actual DB row.
    await expect(recordHealthTriage({ ...fixture, id: tenantJob.id }, evidence)).resolves.toEqual({
      outcome: 'blocked',
    });
    const [first, second] = await Promise.all([
      recordHealthTriage(fixture, evidence),
      recordHealthTriage(fixture, evidence),
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(['recorded', 'replayed']);
    const rows = await rawQuery<{
      status: string;
      notify: boolean;
      aggregate: boolean;
      deliveries: string;
      group_id: string | null;
      organization_id: string | null;
    }>(
      `SELECT a.status, a.notify, a.aggregate, a.group_id, a.organization_id,
         (SELECT COUNT(*)::text FROM notification_deliveries d WHERE d.activity_id = a.id) AS deliveries
       FROM platform_activity_logs a WHERE a.dedup_key = $1`,
      [key],
    );
    expect(rows).toEqual([
      { status: 'critical', notify: false, aggregate: false, group_id: null, organization_id: null, deliveries: '0' },
    ]);
    await rawQuery('UPDATE feature_flags SET enabled = FALSE WHERE key = $1', [HEALTH_TRIAGE_FLAG]);
    await expect(recordHealthTriage(fixture, evidence)).resolves.toEqual({ outcome: 'blocked' });
  } finally {
    env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL = previous;
    if (flagCreated) await rawQuery('DELETE FROM feature_flags WHERE key = $1', [HEALTH_TRIAGE_FLAG]);
    await rawQuery('DELETE FROM job_queue WHERE id = ANY($1::uuid[])', [[job.id, tenantJob.id]]);
    // The audit record is intentionally immutable; test DBs are disposable.
  }
});
