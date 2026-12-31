import { GET, POST } from '@/app/api/admin/organization/crm/route';
import { assignOrganizationPlan } from '@/lib/services/organization-plan.service';
import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { backofficeHeaders, buildRequest } from './helpers/request';
import { rawQuery } from './helpers/db';

const path = '/api/admin/organization/crm';
beforeEach(async () => {
  await resetDatabase();
});
afterEach(async () => {
  await resetDatabase();
});
async function setup() {
  const { organizationId, coordinatorId: userId } = await createTestOrganization();
  await assignOrganizationPlan(organizationId, 'premium_plus', userId, { custom: { monthlyFee: 0 } });
  const headers = backofficeHeaders({ organizationId, userId, platformRole: 'organization_coordinator' });
  return { organizationId, userId, headers };
}
it('creates and tracks private enquiries using the existing CRM tables, rejects other workspaces and preserves consent', async () => {
  const a = await setup(),
    b = await setup();
  const send = (org: typeof a, body: object) =>
    POST(
      buildRequest(path, {
        method: 'POST',
        headers: org.headers,
        body: { organizationId: org.organizationId, ...body },
      }),
    );
  const read = (org: typeof a, other: Record<string, string> = {}) =>
    GET(
      buildRequest(path + '?' + new URLSearchParams({ organizationId: org.organizationId, ...other }), {
        headers: org.headers,
      }),
    );
  const denied = await send(a, {
    action: 'createContact',
    organizationId: b.organizationId,
    name: 'Wrong',
    contactType: 'lead',
  });
  expect(denied.status).toBe(403);
  const res = await send(a, {
    action: 'createContact',
    contactType: 'lead',
    name: 'Example client',
    email: 'client@example.test',
  });
  expect(res.status).toBe(200);
  const contact = (await res.json()).data;
  expect(contact.marketing_opt_in).toBe(false);
  expect((await (await read(b)).json()).data.items).toEqual([]);
  expect((await read(b, { organizationId: a.organizationId })).status).toBe(403);
  expect((await send(b, { action: 'createOpportunity', contactId: contact.id, title: 'Wrong tenant' })).status).toBe(
    404,
  );
  expect((await read(b, { contactId: contact.id })).status).toBe(404);
  const leadResponse = await send(a, { action: 'createOpportunity', contactId: contact.id, title: 'Design enquiry' });
  expect(leadResponse.status).toBe(200);
  const lead = (await leadResponse.json()).data;
  expect(lead.stage).toBe('draft');
  expect(
    (await send(b, { action: 'moveOpportunity', contactId: contact.id, opportunityId: lead.id, stage: 'won' })).status,
  ).toBe(404);
  expect(
    (await send(a, { action: 'moveOpportunity', contactId: contact.id, opportunityId: lead.id, stage: 'proposal' }))
      .status,
  ).toBe(200);
  const page = (await (await read(a, { contactId: contact.id })).json()).data;
  expect(page.items[0]).toMatchObject({ id: lead.id, stage: 'proposal' });
  const activity = await rawQuery<{ body: string }>(
    'SELECT body FROM crm_activities WHERE opportunity_id=$1 ORDER BY created_at',
    [lead.id],
  );
  expect(activity.map((x) => x.body)).toEqual(['Opportunity created', 'Stage changed to proposal']);
  await assignOrganizationPlan(a.organizationId, 'starter', a.userId);
  expect((await read(a)).status).toBe(403);
});
