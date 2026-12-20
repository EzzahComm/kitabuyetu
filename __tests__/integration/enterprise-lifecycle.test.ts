import { POST } from '@/app/api/admin/organizations/route';
import { backofficeHeaders, buildRequest } from './helpers/request';
import { withAdminDb } from '@/lib/db';
import { createOrganization } from '@/lib/services/admin-organizations.service';
import { initializeEnterpriseTrial } from '@/lib/services/enterprise-lifecycle';
import { enqueuePlatformEvent, deliverPlatformEvent } from '@/lib/services/platform-delivery';
import { recordEnterpriseReceipt } from '@/lib/services/enterprise-billing.service';
import { createOrgCoordinator } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';

const original = process.env;
beforeEach(async () => {
  process.env = {
    ...original,
    ENTERPRISE_PILOTS_ENABLED: 'false',
    PLATFORM_CLICKUP_ENABLED: 'false',
    PLATFORM_SLACK_ENABLED: 'false',
    PLATFORM_SHEETS_ENABLED: 'false',
  };
  await resetDatabase();
});
afterEach(() => {
  process.env = original;
});
afterAll(resetDatabase);

const input = { name: 'Synthetic enterprise', type: 'ngo' };
const enrollment = { policy: 'pilot', plan: 'starter', terms: {} } as const;

it('rejects disabled pilots, rolls back invalid terms and cannot reset existing coverage', async () => {
  const actor = await createOrgCoordinator();
  await expect(createOrganization(input, actor, enrollment)).rejects.toThrow(/disabled/);
  await expect(
    createOrganization(input, actor, { ...enrollment, policy: 'standard', plan: 'premium_plus' }),
  ).rejects.toThrow(/monthly fee/);
  expect(await rawQuery('select id from organizations')).toHaveLength(0);
  const { id } = await createOrganization(input, actor, { ...enrollment, policy: 'standard' });
  process.env.ENTERPRISE_PILOTS_ENABLED = 'true';
  await expect(withAdminDb((db) => initializeEnterpriseTrial(db, id, 'pilot'))).rejects.toThrow(/newly created/);
  expect(
    await rawQuery('select trial_policy,trial_days,grace_days,invoice_lead_days from enterprise_coverage'),
  ).toEqual([{ trial_policy: 'standard', trial_days: 7, grace_days: 5, invoice_lead_days: 5 }]);
  expect(await rawQuery('select id from platform_integration_deliveries')).toHaveLength(0);
});

it('preserves the pilot period on early payment and isolates destination retries', async () => {
  Object.assign(process.env, {
    ENTERPRISE_PILOTS_ENABLED: 'true',
    PLATFORM_CLICKUP_ENABLED: 'true',
    PLATFORM_SLACK_ENABLED: 'true',
  });
  const actor = await createOrgCoordinator();
  const { id } = await createOrganization(input, actor, enrollment);
  await withAdminDb((db) => enqueuePlatformEvent(db, id, 'trial.started', id));
  const jobs = await rawQuery<{ id: string; destination: string }>(
    `select d.id,d.destination from platform_integration_deliveries d join job_queue j on j.payload->>'id'=d.id::text where j.type='platform_delivery' order by destination`,
  );
  expect(jobs.map((j) => j.destination)).toEqual(['clickup', 'slack']);
  const send = jest.fn().mockResolvedValue(undefined);
  await expect(
    deliverPlatformEvent(
      { id: jobs[0].id },
      {
        clickup: async () => {
          throw Error('private');
        },
      },
    ),
  ).rejects.toThrow('Platform delivery failed');
  await Promise.all([1, 2].map(() => deliverPlatformEvent({ id: jobs[1].id }, { slack: send })));
  await deliverPlatformEvent({ id: jobs[1].id }, { slack: send });
  expect(send).toHaveBeenCalledTimes(1);
  expect(await rawQuery('select destination from platform_integration_deliveries where delivered_at is null')).toEqual([
    { destination: 'clickup' },
  ]);
  await deliverPlatformEvent({ id: jobs[0].id }, { clickup: send });
  await rawQuery(
    `insert into enterprise_invoices(reference,organization_id,due_at,plan_type,amount) select 'ENSTAGE1',organization_id,trial_ends_at,'starter',100 from enterprise_coverage where organization_id=$1`,
    [id],
  );
  for (let i = 0; i < 2; i++)
    await withAdminDb((db) => recordEnterpriseReceipt(db, 'ENSTAGE1', 'SYNTHETIC1', 100, 'stk'));
  expect(
    await rawQuery(
      `select trial_ends_at=trial_started_at+interval '60 days' as pilot, paid_until=trial_ends_at+interval '1 month' as preserved from enterprise_coverage where organization_id=$1`,
      [id],
    ),
  ).toEqual([{ pilot: true, preserved: true }]);
  expect(
    await rawQuery("select id from platform_integration_deliveries where event_type='invoice.settled'"),
  ).toHaveLength(2);
});

it('requires a current super-admin for pilot enrolment and ignores client durations', async () => {
  process.env.ENTERPRISE_PILOTS_ENABLED = 'true';
  const userId = await createOrgCoordinator();
  const request = () =>
    POST(
      buildRequest('/api/admin/organizations', {
        method: 'POST',
        headers: backofficeHeaders({ userId, platformRole: 'super_admin' }),
        body: { ...input, planType: 'starter', trialPolicy: 'pilot', trialDays: 300 },
      }),
    );
  expect((await request()).status).toBe(403);
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [userId]);
  expect((await request()).status).toBe(201);
  expect(await rawQuery('select trial_days from enterprise_coverage')).toEqual([{ trial_days: 60 }]);
});
