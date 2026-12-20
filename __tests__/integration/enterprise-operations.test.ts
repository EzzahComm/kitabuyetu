import { GET } from '@/app/api/admin/operations/route';
import { createTestOrganization } from './helpers/fixtures';
import { backofficeHeaders, buildRequest } from './helpers/request';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';
import { insertJob, logJob, markJobCompleted } from '@/lib/jobs/db';
import { operations } from '@/lib/services/enterprise-operations';

beforeEach(resetDatabase);
afterAll(resetDatabase);
async function setup() {
  const { coordinatorId: userId, organizationId: org } = await createTestOrganization();
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [userId]);
  const headers = backofficeHeaders({ userId, platformRole: 'super_admin' });
  return { userId, org, read: (days = 30) => GET(buildRequest('/api/admin/operations?days=' + days, { headers })) };
}
it('restricts the reporting window and checks current role', async () => {
  const { read, userId } = await setup();
  expect((await read(365)).status).toBe(400);
  await rawQuery("UPDATE members SET platform_role='ceo' WHERE id=$1", [userId]);
  expect((await read()).status).toBe(403);
  expect((await operations(userId, 'ceo', 7))?.customers).toBe(1);
  await rawQuery('UPDATE members SET is_active=false WHERE id=$1', [userId]);
  expect(await operations(userId, 'ceo', 7)).toBeNull();
});
it('separates current exceptions from receipts and excludes sensitive values', async () => {
  const { read, org } = await setup();
  await rawQuery(
    "INSERT INTO enterprise_customer_health(organization_id,score,band,progress,inactive) VALUES($1,10,'Critical',20,true)",
    [org],
  );
  const [invoice] = await rawQuery<{ reference: string }>(
    "INSERT INTO enterprise_invoices(organization_id,due_at,plan_type,amount,review_required) VALUES($1,now()-interval '1 day','starter',100,true) RETURNING reference",
    [org],
  );
  await rawQuery(
    "INSERT INTO enterprise_mpesa_receipts(receipt,reference,amount,channel,received_at) VALUES('secret123',$1,12.50,'stk',now()-interval '8 days')",
    [invoice.reference],
  );
  const response = await read();
  expect(response.headers.get('cache-control')).toContain('no-store');
  const json = await response.json();
  expect(json.data).toMatchObject({
    customers: 1,
    risk: 1,
    ready: 0,
    missing: 0,
    review: 1,
    overdue: 0,
    receipts: '12.50',
  });
  expect(JSON.stringify(json)).not.toContain('secret123');
  expect(JSON.stringify(json)).not.toContain(org);
  expect(Number((await (await read(7)).json()).data.receipts)).toBe(0);
});
it('counts only confirmed sheet refreshes and redacts failures', async () => {
  const { read } = await setup();
  for (const book of ['success', 'finance']) {
    const id = await insertJob('sheets_sync', { book });
    await markJobCompleted(id!);
    await logJob(id!, 'completed', book === 'success' ? 'Sheets success refreshed' : 'Sheets disabled');
  }
  const failed = await insertJob('social_editorial', { secret: 'never-display' });
  await rawQuery("UPDATE job_queue SET status='failed',last_error='never-display' WHERE id=$1", [failed]);
  const { data } = await (await read()).json();
  expect(data.sheets).toContainEqual({ book: 'success', last: expect.any(String) });
  expect(data.sheets).toContainEqual({ book: 'finance', last: null });
  expect(data.jobs.social_editorial).toBe(1);
  expect(JSON.stringify(data)).not.toContain('never-display');
});

it('keeps pending review current while counting only recent WhatsApp activity', async () => {
  const { read, org } = await setup();
  await rawQuery(
    `WITH p AS (INSERT INTO enterprise_wa_preferences(membership_id,phone_hash,billing,onboarding,language)
 SELECT id,'hidden-hash',true,true,'en' FROM organization_members WHERE organization_id=$1 RETURNING membership_id)
 INSERT INTO enterprise_wa_messages(membership_id,phone_hash,milestone,cycle,template,language,status,created_at)
 SELECT membership_id,'hidden-hash','welcome',n::text,'private-template','en','read',now()-n*interval '1 day' FROM p CROSS JOIN (VALUES(1),(10)) v(n)`,
    [org],
  );
  await rawQuery(`WITH src AS (INSERT INTO social_sources(document_id,revision) VALUES('internal-doc','rev') RETURNING id)
 INSERT INTO social_drafts(source_id,channel,copy,resource,created_at)
 SELECT id,'facebook','private-caption','test',now()-interval '2 months' FROM src`);
  const data = (await (await read(7)).json()).data;
  expect(data.wa.read).toBe(1);
  expect(data.social.review).toBe(1);
  expect(JSON.stringify(data)).not.toMatch(/hidden-hash|private-template|private-caption/);
  expect((await (await read(30)).json()).data.wa.read).toBe(2);
  await rawQuery('TRUNCATE social_sources CASCADE');
});
