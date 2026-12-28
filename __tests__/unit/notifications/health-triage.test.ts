import { withAdminDb } from '@/lib/db';
import { env } from '@/lib/env';
import { setTickDeadline } from '@/lib/jobs/deadline';
import type { Job } from '@/lib/jobs/types';
import { classifyHealthTriage, recordHealthTriage, type HealthObservation } from '@/lib/notifications/health-triage';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn() }));
jest.mock('@/lib/env', () => ({ env: {} }));

const query = jest.fn();
const job = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'system_health_check',
  status: 'processing',
  attempts: 0,
  payload: {},
} satisfies Pick<Job, 'id' | 'type' | 'status' | 'attempts' | 'payload'>;
const healthy: HealthObservation[] = [
  { check: 'database', status: 'ok' },
  { check: 'redis', status: 'ok' },
  { check: 'sms_provider', status: 'ok' },
  { check: 'job_queue', status: 'ok' },
  { check: 'job_failures', status: 'ok' },
  { check: 'mpesa_callbacks', status: 'ok' },
];
const failure = (name: HealthObservation['check']) =>
  healthy.map((o) => (o.check === name ? { ...o, status: 'failed' } : o));

beforeEach(() => {
  query.mockReset();
  (withAdminDb as jest.Mock).mockReset().mockImplementation((fn) => fn({ query }));
  env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL = new Date(Date.now() + 60_000).toISOString();
});
afterEach(() => {
  setTickDeadline(null);
  delete env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL;
});
const allowedGate = () => query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: job.id }] });

describe('health evidence classification', () => {
  it('requires every expected probe to classify healthy', () => {
    expect(classifyHealthTriage(healthy)).toMatchObject({ classification: 'healthy', unknown: [], failed: [] });
    expect(classifyHealthTriage(healthy.slice(0, -1))).toMatchObject({
      classification: 'unknown',
      unknown: ['mpesa_callbacks'],
      recommendations: ['verify_missing_telemetry'],
    });
  });
  it.each(['redis', 'sms_provider', 'job_failures'] as const)('classifies %s warning', (check) => {
    expect(classifyHealthTriage(failure(check))).toMatchObject({ classification: 'warning', failed: [check] });
  });
  it.each(['database', 'job_queue', 'mpesa_callbacks'] as const)('classifies %s critical', (check) => {
    expect(classifyHealthTriage(failure(check))).toMatchObject({ classification: 'critical', failed: [check] });
  });
  it('retains unknown checks even when a critical signal is present', () => {
    expect(classifyHealthTriage([{ check: 'database', status: 'failed' }])).toMatchObject({
      classification: 'critical',
      unknown: ['redis', 'sms_provider', 'job_queue', 'job_failures', 'mpesa_callbacks'],
    });
  });
  it.each([
    null,
    [{ check: 'database', status: 'ok', detail: 'FAKE_PRIVATE_TOKEN' }],
    [{ check: 'database', status: 'send_sms' }],
    [
      { check: 'database', status: 'ok' },
      { check: 'database', status: 'failed' },
    ],
    [{ check: 'tenant_name', status: 'ok' }],
  ])('rejects malformed or unexpected evidence (%#)', (input) => {
    const result = classifyHealthTriage(input);
    expect(result).toMatchObject({ classification: 'unknown', validEvidence: false, failed: [] });
    expect(result.unknown).toHaveLength(6);
    expect(JSON.stringify(result)).not.toContain('FAKE_PRIVATE_TOKEN');
    expect(result.recommendations).toEqual(['verify_missing_telemetry']);
  });
});
describe('shadow-only audit', () => {
  it.each([undefined, 'invalid', '2026-01-01T00:00:00Z', '2099-01-01T00:00:00Z'])(
    'defaults off for absent, malformed, expired or unbounded expiry (%#)',
    async (until) => {
      env.SYSTEM_HEALTH_TRIAGE_SHADOW_UNTIL = until;
      await expect(recordHealthTriage(job, healthy)).resolves.toEqual({ outcome: 'disabled' });
      expect(withAdminDb).not.toHaveBeenCalled();
    },
  );
  it.each([
    { payload: { groupId: 'unrelated-tenant' } },
    { payload: { action: 'send_sms' } },
    { id: 'not-a-job-id' },
    { status: 'pending' as const },
    { type: 'admin_alert_deliver' as const },
    { attempts: 3 },
    { attempts: -1 },
  ])('rejects wrong scope, state, id, or retry cap (%#)', async (overrides) => {
    await expect(recordHealthTriage({ ...job, ...overrides }, healthy)).resolves.toEqual({ outcome: 'blocked' });
    expect(withAdminDb).not.toHaveBeenCalled();
  });
  it('honors the current tick time budget', async () => {
    setTickDeadline(Date.now() + 10_000);
    await expect(recordHealthTriage(job, healthy)).resolves.toEqual({ outcome: 'budget_exhausted' });
    expect(withAdminDb).not.toHaveBeenCalled();
  });
  it('does not attempt another connection during a database outage', async () => {
    await expect(recordHealthTriage(job, failure('database'))).resolves.toEqual({ outcome: 'database_unavailable' });
    expect(withAdminDb).not.toHaveBeenCalled();
  });
  it('requires an existing claimed platform job and enabled global flag in the locked DB gate', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(recordHealthTriage(job, healthy)).resolves.toEqual({ outcome: 'blocked' });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain('FOR SHARE OF j, f');
    expect(query.mock.calls[1][0]).toContain("f.applies_to = 'all' AND f.rollout_pct = 100");
    expect(query.mock.calls[1][0]).toContain("j.payload = '{}'::jsonb");
  });
  it('writes one redacted no-notify audit receipt with a stable key', async () => {
    allowedGate().mockResolvedValueOnce({ rows: [{ id: 'audit-id', status: 'critical' }] });
    await expect(recordHealthTriage(job, failure('mpesa_callbacks'))).resolves.toEqual({
      outcome: 'recorded',
      activityId: 'audit-id',
      classification: 'critical',
    });
    const [sql, params] = query.mock.calls[2];
    expect(sql).toContain('false, false)');
    expect(sql).toContain('ON CONFLICT (dedup_key)');
    expect(params[4]).toBe('system-health-triage:v1:' + job.id);
    expect(JSON.parse(params[3])).toMatchObject({
      workflow: 'system_health_triage',
      mode: 'shadow',
      scope: 'platform',
      version: 1,
      recommendations: ['review_callback_backlog_without_replay'],
    });
    expect(query.mock.calls.map(([statement]) => statement).join(' ')).not.toContain('notification_deliveries');
  });
  it('replays the original committed classification after retry or new evidence', async () => {
    allowedGate()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'original', status: 'warning' }] });
    await expect(recordHealthTriage({ ...job, attempts: 1 }, healthy)).resolves.toEqual({
      outcome: 'replayed',
      activityId: 'original',
      classification: 'warning',
    });
    expect(query.mock.calls[3][1][0]).toBe('system-health-triage:v1:' + job.id);
  });
  it('does not claim persistence or retry if the audit store fails', async () => {
    allowedGate().mockRejectedValueOnce(new Error('FAKE_PRIVATE_TOKEN'));
    const receipt = await recordHealthTriage(job, healthy);
    expect(receipt).toEqual({ outcome: 'unrecorded' });
    expect(query).toHaveBeenCalledTimes(3);
  });
});
