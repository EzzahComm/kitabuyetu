/**
 * Shadow-only, platform-scoped triage of the existing health worker's evidence.
 * Never calls a model, notification emitter, provider, or remediation service.
 */
import { withAdminDb } from '@/lib/db';
import { env } from '@/lib/env';
import { tickBudgetExhausted } from '@/lib/jobs/deadline';
import type { Job } from '@/lib/jobs/types';
import { ActivityEventType } from './activity-events';

const CHECKS = ['database', 'redis', 'sms_provider', 'job_queue', 'job_failures', 'mpesa_callbacks'] as const;
export type HealthCheck = (typeof CHECKS)[number];
export type HealthObservation = { check: HealthCheck; status: 'ok' | 'failed' | 'unknown' };
type Classification = 'healthy' | 'warning' | 'critical' | 'unknown';

export const HEALTH_TRIAGE_FLAG = 'system_health_triage_shadow';
const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;

export function classifyHealthTriage(input: unknown) {
  const observations = new Map<HealthCheck, HealthObservation['status']>();
  let valid = Array.isArray(input) && input.length <= CHECKS.length;
  if (valid && Array.isArray(input)) {
    for (const item of input) {
      if (
        !item ||
        typeof item !== 'object' ||
        Object.keys(item).length !== 2 ||
        !CHECKS.includes(item.check) ||
        !['ok', 'failed', 'unknown'].includes(item.status) ||
        observations.has(item.check)
      ) {
        valid = false;
        break;
      }
      observations.set(item.check, item.status);
    }
  }
  if (!valid) observations.clear();

  const checks = CHECKS.map((check) => ({ check, status: observations.get(check) ?? 'unknown' }));
  const failed = checks.filter(({ status }) => status === 'failed').map(({ check }) => check);
  const unknown = checks.filter(({ status }) => status === 'unknown').map(({ check }) => check);
  const critical = failed.some((check) => ['database', 'job_queue', 'mpesa_callbacks'].includes(check));
  const classification: Classification = critical
    ? 'critical'
    : failed.length
      ? 'warning'
      : unknown.length
        ? 'unknown'
        : 'healthy';
  const recommendations = [
    ...(failed.includes('database') ? ['inspect_database_connectivity'] : []),
    ...(failed.includes('redis') ? ['inspect_cache_connectivity'] : []),
    ...(failed.includes('sms_provider') ? ['inspect_sms_circuit'] : []),
    ...(failed.includes('job_queue') || failed.includes('job_failures') ? ['inspect_job_queue'] : []),
    ...(failed.includes('mpesa_callbacks') ? ['review_callback_backlog_without_replay'] : []),
    ...(unknown.length ? ['verify_missing_telemetry'] : []),
  ];
  return { classification, checks, failed, unknown, recommendations, validEvidence: valid };
}

type TriageJob = Pick<Job, 'id' | 'type' | 'status' | 'attempts' | 'payload'>;
type Receipt =
  | { outcome: 'recorded' | 'replayed'; activityId: string; classification: Classification }
  | { outcome: 'disabled' | 'blocked' | 'budget_exhausted' | 'database_unavailable' | 'unrecorded' };

/**
 * One immutable activity record per claimed platform health job, after an
 * explicit, expiring pilot gate. Missing flag is OFF; only a global 100%
 * flag may enable this platform-only workflow. The existing tenant flag
 * evaluator's default/missing and subject semantics are not used here.
 *
 * Both gate rows are locked until commit. Existing audit/digest code only
 * dispatches notify=true rows. The direct audit insert explicitly disables
 * notify/aggregate and cannot fall through to emitActivity's outage fallback.
 */
export async function recordHealthTriage(job: TriageJob, evidence: unknown): Promise<Receipt> {
  const until = env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL;
  const remaining =
    until && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(until) ? Date.parse(until) - Date.now() : NaN;
  if (!Number.isFinite(remaining) || remaining <= 0 || remaining > MAX_WINDOW_MS) return { outcome: 'disabled' };
  if (
    job.type !== 'system_health_check' ||
    job.status !== 'processing' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(job.id) ||
    !Number.isInteger(job.attempts) ||
    job.attempts < 0 ||
    job.attempts >= MAX_ATTEMPTS ||
    !job.payload ||
    Object.keys(job.payload).length !== 0
  )
    return { outcome: 'blocked' };

  // A failed DB probe cannot support a durable DB receipt. Leave the existing
  // health worker to alert; don't spend another connection timeout on triage.
  const triage = classifyHealthTriage(evidence);
  if (triage.failed.includes('database')) return { outcome: 'database_unavailable' };
  if (tickBudgetExhausted(15_000)) return { outcome: 'budget_exhausted' };

  try {
    return await withAdminDb(async (db) => {
      await db.query("SET LOCAL statement_timeout = '1500ms'");
      const gate = await db.query(
        `SELECT j.id FROM job_queue j
         JOIN feature_flags f ON f.key = $2 AND f.enabled AND f.applies_to = 'all' AND f.rollout_pct = 100
         WHERE j.id = $1 AND j.type = 'system_health_check' AND j.status = 'processing'
           AND j.payload = '{}'::jsonb AND j.attempts = $3 AND j.attempts < 3
           AND $4::timestamptz > clock_timestamp() AND $4::timestamptz <= clock_timestamp() + INTERVAL '24 hours'
         FOR SHARE OF j, f`,
        [job.id, HEALTH_TRIAGE_FLAG, job.attempts, until],
      );
      if (!gate.rows.length) return { outcome: 'blocked' };
      const dedupKey = `system-health-triage:v1:${job.id}`;
      const description = `Shadow only: ${triage.classification}; failed: ${triage.failed.join(', ') || 'none'}; unknown: ${triage.unknown.join(', ') || 'none'}; proposed: ${triage.recommendations.join(', ') || 'none'}.`;
      const inserted = await db.query<{ id: string; status: Classification }>(
        `INSERT INTO platform_activity_logs
           (event_type, severity, title, description, status, metadata, dedup_key, notify, aggregate)
         VALUES ($1, 'INFO', 'System Health Triage (Shadow)', $2, $3, $4::jsonb, $5, false, false)
         ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
         RETURNING id, status`,
        [
          ActivityEventType.SYSTEM_HEALTH_TRIAGE,
          description,
          triage.classification,
          JSON.stringify({
            workflow: 'system_health_triage',
            version: 1,
            mode: 'shadow',
            scope: 'platform',
            jobId: job.id,
            ...triage,
          }),
          dedupKey,
        ],
      );
      if (inserted.rows[0]) {
        return { outcome: 'recorded', activityId: inserted.rows[0].id, classification: inserted.rows[0].status };
      }
      // The first committed evidence wins; a retry after a crash reads the
      // original receipt, even if newly sampled checks would classify differently.
      const existing = await db.query<{ id: string; status: Classification }>(
        'SELECT id, status FROM platform_activity_logs WHERE dedup_key = $1 AND event_type = $2 AND NOT notify AND NOT aggregate',
        [dedupKey, ActivityEventType.SYSTEM_HEALTH_TRIAGE],
      );
      if (!existing.rows[0]) return { outcome: 'unrecorded' };
      return { outcome: 'replayed', activityId: existing.rows[0].id, classification: existing.rows[0].status };
    });
  } catch {
    // No blind retry, raw error details or notification fallback. Existing
    // job log can expose an unrecorded result, but not imply persistence.
    return { outcome: 'unrecorded' };
  }
}
