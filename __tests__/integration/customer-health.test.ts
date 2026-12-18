import { GET as onboarding } from '@/app/api/admin/organization/onboarding/route';
import { GET as staff } from '@/app/api/admin/organizations/[id]/customer-health/route';
import { refreshCustomerHealth, getCustomerHealth } from '@/lib/services/customer-health';
import { assignGroupToOrganization } from '@/lib/services/admin-organizations.service';
import { createTestOrganization, createTestGroup } from './helpers/fixtures';
import { rawQuery } from './helpers/db';
import { backofficeHeaders, buildRequest } from './helpers/request';
import { resetDatabase } from './helpers/cleanup';

const original = process.env;
beforeEach(async () => {
  process.env = {
    ...original,
    CUSTOMER_HEALTH_ENABLED: 'true',
    PLATFORM_CLICKUP_ENABLED: 'true',
    PLATFORM_SLACK_ENABLED: 'false',
    PLATFORM_SHEETS_ENABLED: 'false',
  };
  await resetDatabase();
});
afterEach(() => {
  process.env = original;
});
afterAll(resetDatabase);

it('scopes live progress to the current organisation and keeps risk data staff-only', async () => {
  const { organizationId: id, coordinatorId: userId } = await createTestOrganization();
  const { organizationId: other } = await createTestOrganization();
  const headers = backofficeHeaders({ userId, platformRole: 'organization_coordinator', organizationId: id });
  const request = () => buildRequest('/api/admin/organization/onboarding?organizationId=' + other, { headers });
  const initial = await onboarding(request());
  expect(initial.status).toBe(200);
  const {
    data: { setup },
  } = await initial.json();
  expect(Object.keys(setup).sort()).toEqual(['progress', 'steps']);
  expect(setup.progress).toBe(20);
  await rawQuery("UPDATE organizations SET phone='254700000001' WHERE id=$1", [id]);
  expect((await (await onboarding(request())).json()).data.setup.progress).toBe(40);
  expect((await getCustomerHealth(other))?.progress).toBe(20);
  expect((await staff(request(), { params: Promise.resolve({ id }) })).status).toBe(403);
  await rawQuery("UPDATE organization_members SET status='archived',archived_at=now() WHERE organization_id=$1", [id]);
  expect((await onboarding(request())).status).toBe(403);
});

it('handles concurrent refresh, stale accounts, recovery and the seven-day follow-up cooldown', async () => {
  const { organizationId: id, coordinatorId } = await createTestOrganization();
  await rawQuery("UPDATE organizations SET created_at=now()-interval '10 days' WHERE id=$1", [id]);
  await Promise.all([refreshCustomerHealth(), refreshCustomerHealth()]);
  const follow = () => rawQuery("select id from platform_integration_deliveries where event_type='customer.followup'");
  expect(await follow()).toHaveLength(1);
  expect(await rawQuery('select inactive,revision::int from enterprise_customer_health')).toEqual([
    { inactive: true, revision: 1 },
  ]);
  await rawQuery("UPDATE enterprise_customer_health SET checked_at=now()-interval '1 day'");
  await refreshCustomerHealth();
  expect(await follow()).toHaveLength(1);
  await rawQuery(
    "INSERT INTO audit_logs(organization_id,actor_id,action,resource_type) VALUES ($1,$2,'organization.profile.updated','organization')",
    [id, coordinatorId],
  );
  expect((await getCustomerHealth(id))?.inactive).toBe(false);
  process.env.CUSTOMER_HEALTH_ENABLED = 'false';
  expect((await refreshCustomerHealth()).message).toMatch(/disabled/);
});

it('emits one completion across refreshes and restricts the internal score to the permitted scope', async () => {
  const { organizationId: id, coordinatorId } = await createTestOrganization();
  const { groupId } = await createTestGroup();
  await assignGroupToOrganization(id, groupId, coordinatorId);
  await rawQuery("UPDATE organizations SET type='faith_based',email='test@example.org' WHERE id=$1", [id]);
  await rawQuery('UPDATE organization_subscriptions SET max_staff=1 WHERE organization_id=$1', [id]);
  await refreshCustomerHealth();
  await rawQuery("UPDATE enterprise_customer_health SET checked_at=now()-interval '1 day'");
  await refreshCustomerHealth();
  expect(
    await rawQuery("SELECT event_type FROM platform_integration_deliveries WHERE event_type='onboarding.completed'"),
  ).toHaveLength(1);
  const headers = backofficeHeaders({ userId: coordinatorId, platformRole: 'support' });
  const request = () => buildRequest('/api/admin/organizations/' + id + '/customer-health', { headers });
  const response = await staff(request(), { params: Promise.resolve({ id }) });
  expect((await response.json()).data.setup).toMatchObject({ progress: 100, score: 100 });
  headers['x-organization-locked'] = 'true';
  expect((await staff(request(), { params: Promise.resolve({ id }) })).status).toBe(404);
});
