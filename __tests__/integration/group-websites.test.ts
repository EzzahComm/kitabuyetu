import { GET, POST } from '@/app/api/v1/website/route';
import { provisionWebsite, publicGroupWebsite, recordWebsiteView } from '@/lib/services/group-websites';
import { createTestGroup, addGroupOfficer } from './helpers/fixtures';
import { authHeaders, buildRequest } from './helpers/request';
import { rawQuery } from './helpers/db';
import { resetDatabase } from './helpers/cleanup';

beforeEach(resetDatabase);
afterAll(resetDatabase);
it('lets a group with a purchased website manage only its own site, roles and orders', async () => {
  const a = await createTestGroup('chairperson', { subscribed: false });
  const b = await createTestGroup('chairperson');
  const staff = await addGroupOfficer(a.groupId, a.officerId, 'member');
  const send = (group = a, body?: object, userId = group.officerId) =>
    (body ? POST : GET)(
      buildRequest('/api/v1/website', {
        headers: authHeaders({
          groupId: group.groupId,
          userId,
          role: userId === group.officerId ? 'chairperson' : 'member',
        }),
        method: body ? 'POST' : 'GET',
        body,
      }),
    );
  const provision = { slug: 'art-fixture', linkedUrl: 'https://example.org', enabled: true };
  expect((await send()).status).toBe(404);
  await provisionWebsite(a.groupId, a.officerId, provision);
  await provisionWebsite(b.groupId, b.officerId, { ...provision, slug: 'second-fixture' });
  expect((await send(a, undefined, staff)).status).toBe(404);
  const draft = {
    headline: 'Art studio',
    intro: '',
    campaign: '',
    layout: 'cards',
    events: [],
    products: [{ name: 'Print', available: true, price: '100', photo: '', description: '' }],
  };
  const publish = { organizationId: a.groupId, revision: 0, action: 'publish', site: draft };
  expect((await send(b, publish)).status).toBe(403);
  expect((await send(a, publish)).status).toBe(200);
  expect((await publicGroupWebsite(provision.slug))?.site.headline).toBe(draft.headline);
  expect(await publicGroupWebsite('second-fixture')).toBeNull();
  expect((await send(a, { action: 'staff', groupId: a.groupId, memberId: staff, role: 'store_manager' })).status).toBe(
    200,
  );
  const update = { ...publish, revision: 1, site: { ...draft, headline: 'Unapproved title', products: [] } };
  expect((await send(a, update, staff)).status).toBe(403);
  const response = await send(a, { ...update, action: 'save' }, staff);
  expect(response.status).toBe(200);
  expect((await response.json()).data.draft).toMatchObject({ headline: draft.headline, products: [] });
  expect((await publicGroupWebsite(provision.slug))?.site.products).toHaveLength(1);
  expect(
    (await send(a, { action: 'order', groupId: a.groupId, reference: 'A1', item: 'Print', status: 'enquiry' }, staff))
      .status,
  ).toBe(200);
  await recordWebsiteView(a.groupId);
  expect((await (await send()).json()).data).toMatchObject({ views: 1, orders: [{ reference: 'A1' }] });
  expect((await (await send(b)).json()).data).toMatchObject({ views: 0, orders: [] });
  const assign = (role: string | null) => ({ action: 'staff', groupId: a.groupId, memberId: staff, role });
  expect((await send(a, assign('administrator'), staff)).status).toBe(403);
  expect((await send(a, assign('editor'))).status).toBe(200);
  expect((await send(a, { ...update, action: 'save' }, staff)).status).toBe(409);
  const edit = { ...publish, action: 'save', revision: 2, site: { ...draft, headline: 'New draft' } };
  const edited = await send(a, edit, staff);
  expect((await edited.json()).data).toMatchObject({
    draft: { headline: 'New draft', products: [] },
    orders: [],
    staff: [],
  });
  expect((await send(a, assign('analyst'))).status).toBe(200);
  expect((await (await send(a, undefined, staff)).json()).data).toMatchObject({
    role: 'analyst',
    draft: null,
    orders: [],
    staff: [],
  });
  expect((await send(a, { ...edit, revision: 3 }, staff)).status).toBe(403);
  expect((await send(a, assign(null))).status).toBe(200);
  expect((await send(a, undefined, staff)).status).toBe(404);
  expect((await send(a, assign('administrator'))).status).toBe(200);
  expect((await send(a, { action: 'unpublish', organizationId: a.groupId, revision: 3 }, staff)).status).toBe(200);
  expect(await publicGroupWebsite(provision.slug)).toBeNull();
  expect((await send(a, { ...publish, revision: 4 }, staff)).status).toBe(200);
  expect((await publicGroupWebsite(provision.slug))?.site.headline).toBe(draft.headline);
  await rawQuery('UPDATE group_members SET is_active=false WHERE group_id=$1 AND member_id=$2', [a.groupId, staff]);
  expect((await send(a, undefined, staff)).status).toBe(404);
  await provisionWebsite(a.groupId, a.officerId, { ...provision, enabled: false });
  expect((await send()).status).toBe(404);
  expect(await publicGroupWebsite(provision.slug)).toBeNull();
});
