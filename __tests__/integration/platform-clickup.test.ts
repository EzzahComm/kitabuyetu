import { createHmac } from 'node:crypto';
import { POST } from '@/app/api/v1/webhooks/clickup/route';
import { scanClickUp, queueSupport } from '@/lib/services/platform-clickup';
import { deliverPlatformEvent } from '@/lib/services/platform-delivery';
import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

const original = process.env;
const originalFetch = global.fetch;
const space = () => Response.json({ spaces: [{ id: '9', name: 'Kitabu Yetu', private: true }] });
const calls: string[] = [];
beforeEach(async () => {
  await resetDatabase();
  await rawQuery('TRUNCATE platform_clickup_tasks');
  calls.length = 0;
  process.env = {
    ...original,
    PLATFORM_CLICKUP_ENABLED: 'true',
    CLICKUP_BOOTSTRAP: 'true',
    CLICKUP_SUPPORT: 'true',
    CLICKUP_SALES: 'true',
    CLICKUP_API_TOKEN: 'mock',
    CLICKUP_SPACE_ID: '9',
    CLICKUP_CUSTOMER_LIST: '1',
    CLICKUP_SUPPORT_LIST: '2',
    CLICKUP_SALES_LIST: '3',
    CLICKUP_WEBHOOK_ID: 'hook',
    CLICKUP_WEBHOOK_SECRET: 'test',
  };
  global.fetch = jest.fn(async (url, options) => {
    if (String(url).includes('/team/')) return space();
    if (options?.method === 'GET')
      return Response.json({
        space: { id: '9' },
        name: ['', 'Customer Success', 'Customer Support', 'Sales & Growth'][Number(String(url).slice(-1))],
      });
    calls.push(String(options?.body));
    return Response.json({ id: 'task' + calls.length });
  });
});
afterEach(async () => {
  process.env = original;
  global.fetch = originalFetch;
  await rawQuery('TRUNCATE platform_clickup_tasks');
  await resetDatabase();
});
async function bootstrap() {
  await createTestOrganization();
  await scanClickUp();
  await scanClickUp();
  const rows = await rawQuery<{ id: string }>(
    "SELECT id FROM platform_integration_deliveries WHERE event_type='clickup.bootstrap'",
  );
  expect(rows).toHaveLength(1);
  return rows[0];
}
it('creates a customer with subtasks once and records only authenticated status changes', async () => {
  const payload = await bootstrap();
  await deliverPlatformEvent(payload);
  const n = calls.length;
  expect(n).toBeGreaterThan(2);
  expect(calls[1]).toContain('"parent":"task1"');
  await deliverPlatformEvent(payload);
  expect(calls).toHaveLength(n);
  const send = (date: string, status: string, secret = 'test') => {
    const body = JSON.stringify({
      event: 'taskStatusUpdated',
      webhook_id: 'hook',
      task_id: 'task1',
      history_items: [{ field: 'status', date, after: { status } }],
    });
    return POST(
      new Request('http://localhost/', {
        method: 'POST',
        body,
        headers: { 'x-signature': createHmac('sha256', secret).update(body).digest('hex') },
      }),
    );
  };
  expect((await send('1700000000002', 'bad', 'invalid')).status).toBe(401);
  expect((await send('1700000000001', 'open')).status).toBe(204);
  await send('1700000000000', 'old');
  expect(await rawQuery("SELECT remote_status FROM platform_clickup_tasks WHERE task_id='task1'")).toEqual([
    { remote_status: 'open' },
  ]);
});
it('blocks a second POST after an ambiguous create', async () => {
  const payload = await bootstrap();
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce(space())
    .mockResolvedValueOnce(Response.json({ space: { id: '9' }, name: 'Customer Success' }))
    .mockRejectedValueOnce(Error('timeout'))
    .mockResolvedValueOnce(space())
    .mockResolvedValueOnce(Response.json({ space: { id: '9' }, name: 'Customer Success' }));
  await expect(deliverPlatformEvent(payload)).rejects.toThrow();
  await expect(deliverPlatformEvent(payload)).rejects.toThrow();
  expect(global.fetch).toHaveBeenCalledTimes(5);
});
it('deduplicates explicit requests and excludes message content and phone numbers', async () => {
  const { coordinatorId } = await createTestOrganization();
  const from = '254712345678';
  await rawQuery('UPDATE members SET phone=$1,phone_verified=true WHERE id=$2', [from, coordinatorId]);
  for (const body of ['STOP', 'private', 'msaada', 'msaada']) await queueSupport({ from, id: body, text: { body } });
  const rows = await rawQuery<{ id: string }>(
    "SELECT id FROM platform_integration_deliveries WHERE event_type='clickup.support'",
  );
  expect(rows).toHaveLength(1);
  await deliverPlatformEvent(rows[0]);
  expect(calls.join()).not.toMatch(/254712345678|msaada/);
});

it('mirrors approved outreach once without copying email content', async () => {
  const { coordinatorId } = await createTestOrganization();
  await rawQuery(
    `INSERT INTO enterprise_outreach_drafts(organization,email,source_url,source_checked_on,subject,body,status,submitted_by)
 VALUES('Synthetic sales','synthetic@example.org','https://example.org',current_date,'private','private','approved',$1)`,
    [coordinatorId],
  );
  await scanClickUp();
  await scanClickUp();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('Synthetic sales');
  expect(calls[0]).not.toMatch(/private|example.org/);
});
it('refuses to post when the space has become public', async () => {
  const payload = await bootstrap();
  global.fetch = jest
    .fn()
    .mockResolvedValue(Response.json({ spaces: [{ id: '9', name: 'Kitabu Yetu', private: false }] }));
  await expect(deliverPlatformEvent(payload)).rejects.toThrow();
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(await rawQuery('SELECT * FROM platform_clickup_tasks')).toHaveLength(0);
});
