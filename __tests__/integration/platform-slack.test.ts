import { withAdminDb } from '@/lib/db';
import { enqueuePlatformEvent, deliverPlatformEvent } from '@/lib/services/platform-delivery';
import { sendSlackDigest } from '@/lib/services/platform-slack';
import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
const original = process.env;
const originalFetch = global.fetch;
const digest = { period: 'weekly', date: '2026-12-14' };
const messages: string[] = [];
let shared = false;
let outcome = 'ok';
beforeEach(async () => {
  await resetDatabase();
  await rawQuery('TRUNCATE platform_slack_receipts');
  process.env = {
    ...original,
    PLATFORM_SLACK_ENABLED: 'true',
    KY_SLACK_BOT_TOKEN: 'synthetic',
    KY_SLACK_MANAGEMENT_CHANNEL: 'C00000001',
    KY_SLACK_SUCCESS_CHANNEL: 'C00000002',
    KY_SLACK_DIGESTS: 'true',
  };
  messages.length = 0;
  shared = false;
  outcome = 'ok';
  global.fetch = jest.fn(async (url, opts) => {
    if (String(url).endsWith('auth.test')) return Response.json({ ok: true, team_id: 'T0B5VQL6ETV' });
    if (String(url).includes('conversations.info'))
      return Response.json({
        ok: true,
        channel: {
          id: String(url).split('=').pop(),
          is_member: true,
          is_private: true,
          is_shared: shared,
          is_ext_shared: false,
          is_archived: false,
        },
      });
    messages.push(String(opts?.body));
    if (outcome === 'timeout') throw Error('timeout');
    return Response.json({ ok: outcome === 'ok', channel: JSON.parse(String(opts?.body)).channel, ts: '123.456' });
  });
});
afterEach(async () => {
  global.fetch = originalFetch;
  process.env = original;
  await rawQuery('TRUNCATE platform_slack_receipts');
  await resetDatabase();
});
it('deduplicates digests and refuses a shared channel', async () => {
  shared = true;
  await expect(sendSlackDigest(digest)).rejects.toThrow();
  expect(messages).toHaveLength(0);
  shared = false;
  await sendSlackDigest(digest);
  await sendSlackDigest(digest);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain('Previous 7');
});
it('retries a rejection but holds an uncertain post for review', async () => {
  outcome = 'rejected';
  await expect(sendSlackDigest(digest)).rejects.toThrow();
  outcome = 'timeout';
  await expect(sendSlackDigest(digest)).rejects.toThrow();
  await expect(sendSlackDigest(digest)).rejects.toThrow();
  expect(messages).toHaveLength(2);
});
it('routes current escalations and follow-ups separately, ignoring old revisions', async () => {
  const { organizationId: id } = await createTestOrganization();
  await rawQuery(
    "INSERT INTO enterprise_customer_health(organization_id,score,band,progress,inactive,revision) VALUES($1,10,'Critical',10,true,2)",
    [id],
  );
  await withAdminDb(async (db) => {
    await enqueuePlatformEvent(db, id, 'customer.health_changed', '1');
    await enqueuePlatformEvent(db, id, 'customer.health_changed', '2');
    await enqueuePlatformEvent(db, id, 'customer.followup', '2');
  });
  const rows = await rawQuery<{ id: string }>(
    "SELECT id FROM platform_integration_deliveries WHERE destination='slack' AND event_type LIKE 'customer.%'",
  );
  for (const row of rows) await deliverPlatformEvent(row);
  expect(messages).toHaveLength(2);
  expect(messages.some((m) => m.includes('C00000001') && m.includes('escalation'))).toBe(true);
  expect(messages.some((m) => m.includes('C00000002') && m.includes('follow-up'))).toBe(true);
  expect(messages.join()).not.toContain('Integration Test Org');
});

it('queues Monday reports once across repeated 08:00 EAT ticks', async () => {
  const { enqueueTimeBasedJobs } = await import('@/lib/jobs');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T04:55:00Z'));
  try {
    const reports = () =>
      rawQuery("SELECT payload->>'period' AS period FROM job_queue WHERE type='slack_digest' ORDER BY period");
    await enqueueTimeBasedJobs();
    expect(await reports()).toHaveLength(0);
    clock.mockReturnValue(Date.parse('2026-12-14T05:00:00Z'));
    await enqueueTimeBasedJobs();
    await enqueueTimeBasedJobs();
    expect(await reports()).toEqual([{ period: 'daily' }, { period: 'weekly' }]);
  } finally {
    clock.mockRestore();
  }
});
it('limits settlement review alerts to finance and omits invoice references', async () => {
  process.env.KY_SLACK_FINANCE_CHANNEL = 'C00000003';
  const { organizationId: id } = await createTestOrganization();
  const [invoice] = await rawQuery<{ reference: string }>(
    "INSERT INTO enterprise_invoices(organization_id,due_at,plan_type,amount,settled_at,review_required) VALUES($1,now(),'starter',100,now(),true) RETURNING reference",
    [id],
  );
  await withAdminDb((db) => enqueuePlatformEvent(db, id, 'invoice.settled', invoice.reference));
  const [row] = await rawQuery<{ id: string }>(
    "SELECT id FROM platform_integration_deliveries WHERE destination='slack' AND event_type='invoice.settled'",
  );
  await deliverPlatformEvent(row);
  expect(messages[0]).toContain('C00000003');
  expect(messages[0]).toContain('requires review');
  expect(messages[0]).not.toContain(invoice.reference);
});
