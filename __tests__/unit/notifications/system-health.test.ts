import { pool, withAdminDb } from '@/lib/db';
import { emitActivity } from '@/lib/notifications/activity-notifier';
import { runSystemHealthCheck } from '@/lib/notifications/system-health';
import { classifyHealthTriage } from '@/lib/notifications/health-triage';

jest.mock('@/lib/db', () => ({ withAdminDb: jest.fn(), pool: { connect: jest.fn() } }));
jest.mock('@/lib/notifications/activity-notifier', () => ({ emitActivity: jest.fn().mockResolvedValue({}) }));
jest.mock('@/lib/sms/provider', () => ({ activeSmsProvider: jest.fn(() => 'dry_run') }));
jest.mock('@/lib/redis', () => ({ redis: { ping: jest.fn().mockResolvedValue('PONG') } }));
jest.mock('@/lib/env', () => ({ env: {} }));

const redis = process.env.REDIS_URL;
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  process.env.REDIS_URL = 'fixture';
  (pool.connect as jest.Mock).mockResolvedValue({
    query: jest.fn().mockResolvedValue({ rows: [] }),
    release: jest.fn(),
  });
  (withAdminDb as jest.Mock).mockImplementation((fn) =>
    fn({
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM job_queue')) throw new Error('FIXTURE_SENSITIVE_QUERY_ERROR');
        if (sql.includes('FROM mpesa_callbacks')) return { rows: [{ n: '0' }] };
        return { rows: [] };
      }),
    }),
  );
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  if (redis === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = redis;
});

it('returns explicit redacted observations and never labels omitted queue probes healthy', async () => {
  const result = await runSystemHealthCheck();
  expect(result.failing).toEqual([]);
  expect(classifyHealthTriage(result.observations)).toMatchObject({
    classification: 'unknown',
    unknown: ['job_queue', 'job_failures'],
  });
  expect(JSON.stringify(result)).not.toContain('FIXTURE_SENSITIVE_QUERY_ERROR');
  expect(emitActivity).not.toHaveBeenCalled();
});

it('preserves existing database failure alert behavior without passing error details into triage', async () => {
  (pool.connect as jest.Mock).mockRejectedValue(new Error('FIXTURE_DATABASE_ERROR'));
  const result = await runSystemHealthCheck();
  expect(result).toEqual({ failing: ['database'], observations: [{ check: 'database', status: 'failed' }] });
  expect(classifyHealthTriage(result.observations)).toMatchObject({ classification: 'critical' });
  expect(emitActivity).toHaveBeenCalledTimes(1); // pre-existing health alert, mocked
  expect(withAdminDb).not.toHaveBeenCalled();
});
