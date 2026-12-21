import { GET, PATCH, POST } from '@/app/api/admin/enterprise-outreach/route';
import { PATCH as changePlatformRole } from '@/app/api/admin/users/[id]/route';
import type { OutreachDraft } from '@/lib/enterprise-outreach';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { createTestGroup } from './helpers/fixtures';
import { backofficeHeaders, buildRequest } from './helpers/request';

const route = '/api/admin/enterprise-outreach';

beforeEach(resetDatabase);
afterAll(resetDatabase);

it('imports unique prospects in input order and requires a different reviewer', async () => {
  const { officerId: ceoId } = await createTestGroup('chairperson');
  const { officerId: administratorId } = await createTestGroup('chairperson');
  await rawQuery("UPDATE members SET platform_role = 'ceo' WHERE id = $1", [ceoId]);
  await rawQuery("UPDATE members SET platform_role = 'super_admin' WHERE id = $1", [administratorId]);

  const ceoHeaders = backofficeHeaders({ userId: ceoId, platformRole: 'ceo' });
  const adminHeaders = backofficeHeaders({ userId: administratorId, platformRole: 'super_admin' });
  const source = {
    source_url: 'https://example.org/about',
    source_checked_on: '2026-12-05',
    focus: 'savings_groups',
  };
  const body = {
    prospects: [
      { ...source, email: 'Zulu@example.org', organization: 'Zulu' },
      { ...source, email: 'alpha@example.org', organization: 'Alpha' },
      { ...source, email: 'zulu@example.org', organization: 'Duplicate entry' },
    ],
  };

  const upload = () => POST(buildRequest(route, { method: 'POST', body, headers: adminHeaders }));
  const response = await upload();
  expect(response.status).toBe(201);
  const { data } = (await response.json()) as { data: { drafts: OutreachDraft[]; duplicates: number } };
  expect(data.duplicates).toBe(1);
  expect(data.drafts.map((draft) => draft.organization)).toEqual(['Zulu', 'Alpha']);
  expect(data.drafts[0]).toMatchObject({ submitted_by: administratorId, status: 'pending_review' });
  expect((await (await upload()).json()).data).toEqual({ drafts: [], duplicates: 3 });

  const { id, revision } = data.drafts[0];
  const summary = await GET(buildRequest(`${route}?view=summary`, { headers: ceoHeaders }));
  expect(summary.status).toBe(200);
  const listed = (await summary.json()).data.find((draft: OutreachDraft) => draft.id === id);
  expect(listed).toMatchObject({ id, organization: 'Zulu', status: 'pending_review' });
  expect(listed).not.toHaveProperty('body');
  expect(listed).not.toHaveProperty('eligibility_reason');

  const detailUrl = `${route}?id=${id}`;
  const detail = await GET(buildRequest(detailUrl, { headers: ceoHeaders }));
  expect(detail.status).toBe(200);
  expect((await detail.json()).data).toMatchObject({ id, body: expect.stringContaining('Zulu') });
  const support = backofficeHeaders({ userId: ceoId, platformRole: 'support' });
  expect((await GET(buildRequest(detailUrl, { headers: support }))).status).toBe(403);
  expect((await GET(buildRequest(`${route}?id=malformed`, { headers: ceoHeaders }))).status).toBe(400);
  expect(
    (await GET(buildRequest(`${route}?id=00000000-0000-4000-8000-000000000001`, { headers: ceoHeaders }))).status,
  ).toBe(404);
  const legacyList = await GET(buildRequest(route, { headers: ceoHeaders }));
  expect((await legacyList.json()).data.find((draft: OutreachDraft) => draft.id === id)).toHaveProperty('body');

  const approve = (headers: Record<string, string>) =>
    PATCH(buildRequest(route, { method: 'PATCH', body: { id, revision, action: 'approve' }, headers }));
  expect((await approve(adminHeaders)).status).toBe(409);
  expect((await approve(ceoHeaders)).status).toBe(200);
  expect((await approve(ceoHeaders)).status).toBe(409);
  expect(
    await rawQuery(
      'SELECT action, actor_id FROM enterprise_outreach_review_events WHERE draft_id = $1 ORDER BY revision',
      [id],
    ),
  ).toEqual([
    { action: 'submit', actor_id: administratorId },
    { action: 'approve', actor_id: ceoId },
  ]);
});

it('audits CEO assignment and blocks the CEO from modifying the Super Admin role', async () => {
  const { officerId: administratorId } = await createTestGroup('chairperson');
  const { officerId: ceoId } = await createTestGroup('chairperson');
  await rawQuery("UPDATE members SET platform_role = 'super_admin' WHERE id = $1", [administratorId]);

  const assign = (id: string, actorId: string, actorRole: 'super_admin' | 'ceo', platformRole: string) =>
    changePlatformRole(
      buildRequest(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: { platformRole },
        headers: backofficeHeaders({ userId: actorId, platformRole: actorRole }),
      }),
      { params: Promise.resolve({ id }) },
    );

  expect((await assign(ceoId, administratorId, 'super_admin', 'ceo')).status).toBe(200);
  expect((await assign(administratorId, ceoId, 'ceo', 'member')).status).toBe(403);
  expect(await rawQuery('SELECT platform_role FROM members WHERE id = $1', [administratorId])).toEqual([
    { platform_role: 'super_admin' },
  ]);
  expect(
    await rawQuery(
      "SELECT actor_id FROM audit_logs WHERE resource_id = $1 AND action = 'member.platform_role_update'",
      [ceoId],
    ),
  ).toEqual([{ actor_id: administratorId }]);
});

it('queues an eligible draft only once through the explicit final approval', async () => {
  const { officerId: authorId } = await createTestGroup('chairperson');
  const { officerId: reviewerId } = await createTestGroup('chairperson');
  await rawQuery("UPDATE members SET platform_role = 'super_admin' WHERE id = ANY($1::uuid[])", [
    [authorId, reviewerId],
  ]);
  const author = backofficeHeaders({ userId: authorId, platformRole: 'super_admin' });
  const reviewer = backofficeHeaders({ userId: reviewerId, platformRole: 'super_admin' });
  const { data } = await (
    await POST(
      buildRequest(route, {
        method: 'POST',
        headers: author,
        body: {
          prospects: [
            {
              organization: 'Outreach verification',
              email: 'outreach-verification@example.org',
              source_url: 'https://example.org',
              source_checked_on: '2026-12-05',
              focus: 'savings_groups',
            },
          ],
        },
      }),
    )
  ).json();
  const draft: OutreachDraft = data.drafts[0];
  const act = (headers: Record<string, string>, body: Record<string, unknown>) =>
    PATCH(buildRequest(route, { method: 'PATCH', headers, body: { id: draft.id, revision: draft.revision, ...body } }));
  const sendAction = { action: 'approve_and_send' };
  const previousFlag = process.env.ENTERPRISE_OUTREACH_SEND_ENABLED;
  const previousPassword = process.env.ENTERPRISE_SMTP_PASSWORD;
  try {
    process.env.ENTERPRISE_OUTREACH_SEND_ENABLED = 'false';
    expect((await act(reviewer, sendAction)).status).toBe(409);
    process.env.ENTERPRISE_OUTREACH_SEND_ENABLED = 'true';
    process.env.ENTERPRISE_SMTP_PASSWORD = 'integration-test-placeholder';
    expect((await act(reviewer, sendAction)).status).toBe(409);
    const eligibility = await act(reviewer, {
      action: 'eligibility',
      eligibility: 'eligible',
      reason: 'Synthetic fixture for approval gate verification',
    });
    const { revision } = (await eligibility.json()).data;
    expect((await act(author, { ...sendAction, revision })).status).toBe(409);
    const approved = await act(reviewer, { ...sendAction, revision });
    expect(approved.status).toBe(200);
    expect((await approved.json()).data).toMatchObject({ status: 'approved', delivery_status: 'queued' });
    expect((await act(reviewer, { ...sendAction, revision })).status).toBe(409);
    expect(
      await rawQuery(
        "SELECT actor_id FROM enterprise_outreach_review_events WHERE draft_id = $1 AND action = 'approve'",
        [draft.id],
      ),
    ).toEqual([{ actor_id: reviewerId }]);
  } finally {
    if (previousFlag === undefined) delete process.env.ENTERPRISE_OUTREACH_SEND_ENABLED;
    else process.env.ENTERPRISE_OUTREACH_SEND_ENABLED = previousFlag;
    if (previousPassword === undefined) delete process.env.ENTERPRISE_SMTP_PASSWORD;
    else process.env.ENTERPRISE_SMTP_PASSWORD = previousPassword;
  }
});
