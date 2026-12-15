import { GET as getOffers } from '@/app/api/v1/ecosystem/opportunities/route';
import { POST as apply } from '@/app/api/v1/ecosystem/opportunities/[id]/apply/route';
import { GET as getDetail } from '@/app/api/v1/ecosystem/opportunities/[id]/route';
import { revalidatePath } from 'next/cache';
import { POST } from '@/app/api/admin/ecosystem/opportunities/route';
import { PATCH } from '@/app/api/admin/ecosystem/opportunities/[id]/route';
import { PUT as publish } from '@/app/api/admin/ecosystem/opportunities/[id]/publish/route';
import { PUT as closeOffer } from '@/app/api/admin/ecosystem/opportunities/[id]/close/route';
import { authHeaders, backofficeHeaders, buildRequest } from './helpers/request';
import { createTestGroup } from './helpers/fixtures';
import { listFeaturedOpportunities } from '@/lib/services/ecosystem.service';
import { rawQuery } from './helpers/db';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

it('features at most three published partner offers and returns only public card fields', async () => {
  const [partner] = await rawQuery<{ id: string }>(
    "INSERT INTO ecosystem_partners (name,type) VALUES ('Homepage fixture ' || gen_random_uuid(), 'trainer') RETURNING id",
  );
  try {
    await rawQuery(
      `INSERT INTO ecosystem_opportunities
      (partner_id,title,description,opportunity_type,status,featured,published_at)
      SELECT $1, 'Sample ' || n, 'Details', 'training',
             CASE n WHEN 1 THEN 'draft' WHEN 2 THEN 'closed' ELSE 'published' END,
             n <> 3, NOW() + (CASE WHEN n = 4 THEN 1 ELSE -n END) * INTERVAL '1 minute'
      FROM generate_series(1,8) AS n`,
      [partner.id],
    );
    const offers = await listFeaturedOpportunities();
    expect(offers.map((o) => o.title)).toEqual(['Sample 5', 'Sample 6', 'Sample 7']);
    expect(Object.keys(offers[0]).sort()).toEqual(['id', 'opportunity_type', 'partner_name', 'schedule', 'title']);
    await rawQuery('UPDATE ecosystem_partners SET is_active=false WHERE id=$1', [partner.id]);
    expect(await listFeaturedOpportunities()).toEqual([]);
  } finally {
    await rawQuery('DELETE FROM ecosystem_partners WHERE id=$1', [partner.id]);
  }
});

it('keeps drafts private, publishes selected offers, and removes closed offers', async () => {
  const { officerId } = await createTestGroup('chairperson');
  const headers = backofficeHeaders({ userId: officerId, platformRole: 'super_admin' });
  const [partner] = await rawQuery<{ id: string }>(
    "INSERT INTO ecosystem_partners (name,type) VALUES ('Publishing fixture ' || gen_random_uuid(), 'donor') RETURNING id",
  );
  try {
    const base = '/api/admin/ecosystem/opportunities';
    const create = await POST(
      buildRequest(base, {
        method: 'POST',
        headers,
        body: {
          partner_id: partner.id,
          title: 'Public grant',
          application_url: 'https://example.org/apply',
          amount_min: 1200,
          category: 'Training',
          description: 'Example',
          opportunity_type: 'grant',
          eligibility_rules: { rules: [] },
          featured: false,
        },
      }),
    );
    expect(create.status).toBe(201);
    const {
      data: { id },
    } = await create.json();
    const ctx = { params: Promise.resolve({ id }) };
    const path = base + '/' + id;
    expect((await PATCH(buildRequest(path, { method: 'PATCH', headers, body: { featured: true } }), ctx)).status).toBe(
      200,
    );
    expect(await listFeaturedOpportunities()).toHaveLength(0);
    expect((await publish(buildRequest(path + '/publish', { method: 'PUT', headers }), ctx)).status).toBe(200);
    expect((await listFeaturedOpportunities()).map((o) => o.id)).toEqual([id]);
    const clear = { application_url: null, category: null, amount_min: null };
    const edited = await PATCH(buildRequest(path, { method: 'PATCH', headers, body: clear }), ctx);
    expect((await edited.json()).data).toMatchObject({ ...clear, featured: true });
    expect((await closeOffer(buildRequest(path + '/close', { method: 'PUT', headers }), ctx)).status).toBe(200);
    expect(await listFeaturedOpportunities()).toHaveLength(0);
    expect(revalidatePath).toHaveBeenCalledWith('/');
  } finally {
    await rawQuery('DELETE FROM ecosystem_partners WHERE id=$1', [partner.id]);
  }
});

it('keeps ongoing programmes visible after applications close and enforces the window on submission', async () => {
  const { groupId, officerId } = await createTestGroup('chairperson');
  const headers = backofficeHeaders({ userId: officerId, platformRole: 'super_admin' });
  const [partner] = await rawQuery<{ id: string }>(
    "INSERT INTO ecosystem_partners (name,type) VALUES (gen_random_uuid()::text,'trainer') RETURNING id",
  );
  try {
    const base = '/api/admin/ecosystem/opportunities';
    const body = {
      partner_id: partner.id,
      title: 'Programme',
      description: 'Details',
      opportunity_type: 'programme',
      eligibility_rules: { rules: [] },
      featured: true,
    };
    const create = (schedule: object) =>
      POST(buildRequest(base, { method: 'POST', headers, body: { ...body, schedule } }));
    expect((await create({ start: '2026-03-05', end: '2026-03-01' })).status).toBe(400);
    const schedule = { start: '2020-01-01', end: '2099-01-01', closes: '2019-12-31', location: 'Nairobi' };
    const {
      data: { id },
    } = await (await create(schedule)).json();
    const ctx = { params: Promise.resolve({ id }) };
    const path = base + '/' + id;
    await publish(buildRequest(path + '/publish', { method: 'PUT', headers }), ctx);
    const detail = async () => getDetail(buildRequest('/api/v1/ecosystem/opportunities/' + id), ctx);
    const { data } = await (await detail()).json();
    expect(data.schedule).toEqual(schedule);
    expect(data).not.toHaveProperty('eligibility_rules');
    expect(await listFeaturedOpportunities()).toHaveLength(1);
    const applyNow = () =>
      apply(
        buildRequest('/api/v1/ecosystem/opportunities/' + id + '/apply', {
          method: 'POST',
          headers: authHeaders({ userId: officerId, groupId, role: 'chairperson' }),
          body: { group_name: 'Test', contact_member_name: 'Member', contact_member_phone: '0700000000' },
        }),
        ctx,
      );
    expect((await applyNow()).status).toBe(422);
    const update = (schedule: object) =>
      PATCH(buildRequest(path, { method: 'PATCH', headers, body: { schedule } }), ctx);
    expect((await update({ opens: '2099-01-01' })).status).toBe(200);
    expect((await applyNow()).status).toBe(422);
    expect((await update({})).status).toBe(200);
    expect((await applyNow()).status).toBe(201);
    await rawQuery('UPDATE ecosystem_partners SET is_active=false WHERE id=$1', [partner.id]);
    expect((await detail()).status).toBe(404);
  } finally {
    await rawQuery('DELETE FROM ecosystem_partners WHERE id=$1', [partner.id]);
  }
});

it('retires listings together on the homepage and public feed while keeping published details readable', async () => {
  const [partner] = await rawQuery<{ id: string }>(
    "INSERT INTO ecosystem_partners (name,type) VALUES (gen_random_uuid()::text,'trainer') RETURNING id",
  );
  try {
    const rows = await rawQuery<{ id: string; title: string }>(
      `
      WITH calendar AS (SELECT (now() AT TIME ZONE 'Africa/Nairobi')::date AS today)
      INSERT INTO ecosystem_opportunities
        (partner_id, title, description, opportunity_type, status, featured, published_at, schedule)
      SELECT $1, sample.title, 'Example', 'programme', 'published', true, now(), sample.schedule
      FROM calendar CROSS JOIN LATERAL (VALUES
        ('Final day',jsonb_build_object('start',today-2,'end',today,'closes',today-1)),
        ('Completed',jsonb_build_object('start',today-2,'end',today-1)),
        ('Deadline only',jsonb_build_object('closes',today-1)),
        ('Upcoming',jsonb_build_object('start',today+1,'closes',today-1))
      ) AS sample(title,schedule) RETURNING id,title`,
      [partner.id],
    );
    const list = await getOffers(buildRequest('/api/v1/ecosystem/opportunities?featured=true'));
    const { data } = await list.json();
    expect(data.opportunities.map((o: { title: string }) => o.title).sort()).toEqual(['Final day', 'Upcoming']);
    expect(data.count).toBe(2);
    expect((await listFeaturedOpportunities()).map((o) => o.title).sort()).toEqual(['Final day', 'Upcoming']);
    const id = rows.find((r) => r.title === 'Completed')!.id;
    expect(
      (await getDetail(buildRequest('/api/v1/ecosystem/opportunities/' + id), { params: Promise.resolve({ id }) }))
        .status,
    ).toBe(200);
  } finally {
    await rawQuery('DELETE FROM ecosystem_partners WHERE id=$1', [partner.id]);
  }
});
