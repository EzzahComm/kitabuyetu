import { POST as externalPost, GET as externalGet } from '@/app/api/admin/organizations/[id]/site/route';
import { POST as postSite, GET as getSite } from '@/app/api/admin/organization/site/route';
import { siteSettings } from '@/lib/services/enterprise-sites';
import type { Site } from '@/lib/enterprise-site';
import { Resolver } from 'node:dns/promises';
import { assignOrganizationPlan } from '@/lib/services/organization-plan.service';
import { organizationService } from '@/lib/services/organization.service';
import { changeDomain, domainSettings, publicEntry, publicBrand } from '@/lib/services/enterprise-domains';
import { POST, GET } from '@/app/api/admin/organization/domains/route';
import { POST as adminPost, GET as adminGet } from '@/app/api/admin/organizations/[id]/domains/route';
import { createTestGroup, createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { backofficeHeaders, buildRequest } from './helpers/request';

const host = 'portal.example.org';
const prior = process.env.ENTERPRISE_PLATFORM_HOSTS;
const priorManaged = process.env.ENTERPRISE_MANAGED_DOMAIN;
const priorExternal = process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS;
beforeEach(async () => {
  await resetDatabase();
  process.env.ENTERPRISE_PLATFORM_HOSTS = 'www.kitabuyetu.co.ke';
});
afterEach(async () => {
  jest.restoreAllMocks();
  if (prior === undefined) delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  else process.env.ENTERPRISE_PLATFORM_HOSTS = prior;
  if (priorExternal === undefined) delete process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS;
  else process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = priorExternal;
  if (priorManaged === undefined) delete process.env.ENTERPRISE_MANAGED_DOMAIN;
  else process.env.ENTERPRISE_MANAGED_DOMAIN = priorManaged;
  await resetDatabase();
});
async function setup() {
  const { organizationId, coordinatorId: userId } = await createTestOrganization();
  await assignOrganizationPlan(organizationId, 'premium_plus', userId, { custom: { monthlyFee: 25000 } });
  return { organizationId, userId, role: 'organization_coordinator', groupId: '' } as const;
}
it('isolates DNS proofs, verifies exact records, protects the working address and stops serving expired or downgraded brands', async () => {
  const a = await setup(),
    b = await setup();
  const dns = jest.spyOn(Resolver.prototype, 'resolveTxt').mockResolvedValue([['ky=wrong']]);
  await organizationService.setBranding(a, { primaryColor: '#214365', logoUrl: 'https://example.org/logo.png' });
  const brand = await organizationService.getBranding(a);
  expect(brand.enabled).toBe(true);
  await changeDomain(a, { action: 'request', hostname: host.toUpperCase() });
  const [pending] = await domainSettings(a);
  expect(pending.status).toBe('pending');
  expect(await domainSettings(b)).toEqual([]);
  expect(await publicBrand(host)).toBeNull();
  await expect(changeDomain(b, { action: 'verify', id: pending.id })).rejects.toThrow();
  await expect(changeDomain(a, { action: 'verify', id: pending.id })).rejects.toThrow(/TXT/);
  dns.mockResolvedValue([['ky=', pending.challenge]]);
  await changeDomain(a, { action: 'verify', id: pending.id });
  expect(dns).toHaveBeenCalledWith('_kitabuyetu.portal.example.org.');
  const expected = { name: brand.name, primaryColor: '#214365', logoUrl: 'https://example.org/logo.png' };
  expect(await publicBrand(host)).toEqual(expected);
  expect(await publicBrand('unknown.example.org')).toBeNull();
  await changeDomain(b, { action: 'request', hostname: host });
  const [other] = await domainSettings(b);
  dns.mockResolvedValue([['ky=' + other.challenge]]);
  await expect(changeDomain(b, { action: 'verify', id: other.id })).rejects.toThrow(/owner/);
  await expect(changeDomain(b, { action: 'remove', id: pending.id })).rejects.toThrow();
  await changeDomain(a, { action: 'request', hostname: 'next.example.org' });
  expect(await publicBrand(host)).toEqual(expected);
  await rawQuery("UPDATE enterprise_domains SET verified_at=now()-interval '91 days' WHERE id=$1", [pending.id]);
  expect(await publicBrand(host)).toBeNull();
  expect(await domainSettings(a)).toMatchObject([{ id: pending.id, status: 'expired' }, { status: 'pending' }]);
  dns.mockResolvedValue([['ky=' + pending.challenge]]);
  await changeDomain(a, { action: 'verify', id: pending.id });
  expect(await publicBrand(host)).toEqual(expected);
  expect(await domainSettings(a)).toMatchObject([{ id: pending.id, status: 'verified' }, { status: 'pending' }]);
  await assignOrganizationPlan(a.organizationId, 'starter', a.userId);
  expect((await organizationService.getBranding(a)).enabled).toBe(false);
  expect(await publicBrand(host)).toBeNull();
  await expect(domainSettings(a)).rejects.toThrow(/Premium/);
});
it('uses the signed-in organisation and supports removal', async () => {
  const a = await setup();
  const headers = backofficeHeaders({ ...a, platformRole: 'organization_coordinator' });
  const path = '/api/admin/organization/domains';
  const send = (body: object) => POST(buildRequest(path, { method: 'POST', headers, body }));
  expect((await send({ action: 'request', hostname: host, organizationId: a.organizationId })).status).toBe(400);
  expect((await send({ action: 'request', hostname: host })).status).toBe(200);
  const {
    data: [row],
  } = await (await GET(buildRequest(path, { headers }))).json();
  expect((await send({ action: 'remove', id: row.id })).status).toBe(200);
  expect(await domainSettings(a)).toEqual([]);
});
it('requires both the configured organisation and DNS proof for a managed platform hostname', async () => {
  const a = await setup();
  const b = await setup();
  const managedHost = 'pilot.kitabuyetu.co.ke';
  delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  process.env.ENTERPRISE_MANAGED_DOMAIN = managedHost + '=' + a.organizationId;
  await expect(changeDomain(b, { action: 'request', hostname: managedHost })).rejects.toThrow(/hostname/);
  await changeDomain(a, { action: 'request', hostname: managedHost });
  const [pending] = await domainSettings(a);
  expect(await publicBrand(managedHost)).toBeNull();
  const dns = jest.spyOn(Resolver.prototype, 'resolveTxt').mockResolvedValue([['ky=wrong']]);
  await expect(changeDomain(a, { action: 'verify', id: pending.id })).rejects.toThrow(/TXT/);
  dns.mockResolvedValue([['ky=' + pending.challenge]]);
  await changeDomain(a, { action: 'verify', id: pending.id });
  expect(await publicBrand(managedHost)).not.toBeNull();
  process.env.ENTERPRISE_MANAGED_DOMAIN = managedHost + '=' + b.organizationId;
  expect(await publicBrand(managedHost)).toBeNull();
  await expect(changeDomain(a, { action: 'verify', id: pending.id })).rejects.toThrow(/verification record/);
});
it('supports a current platform super admin only for the configured organization', async () => {
  const a = await setup();
  const b = await setup();
  const managedHost = 'pilot.kitabuyetu.co.ke';
  process.env.ENTERPRISE_MANAGED_DOMAIN = managedHost + '=' + a.organizationId;
  const scope = (id: string) => ({ params: Promise.resolve({ id }) });
  const path = '/api/admin/organizations/' + a.organizationId + '/domains';
  const admin = backofficeHeaders({ userId: b.userId, platformRole: 'super_admin' });
  const read = (headers = admin) => buildRequest(path, { headers });
  const send = (body: object) =>
    adminPost(buildRequest(path, { method: 'POST', headers: admin, body }), scope(a.organizationId));
  expect((await adminGet(read(), scope(a.organizationId))).status).toBe(403);
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [b.userId]);
  expect((await adminGet(read(), scope(b.organizationId))).status).toBe(403);
  const locked = { ...admin, 'x-organization-id': b.organizationId, 'x-organization-locked': 'true' };
  expect((await adminGet(read(locked), scope(a.organizationId))).status).toBe(403);
  expect((await send({ action: 'request', hostname: managedHost })).status).toBe(200);
  const {
    data: [pending],
  } = await (await adminGet(read(), scope(a.organizationId))).json();
  const dns = jest.spyOn(Resolver.prototype, 'resolveTxt').mockResolvedValue([['ky=' + pending.challenge]]);
  expect((await send({ action: 'verify', id: pending.id })).status).toBe(200);
  expect(dns).toHaveBeenCalledWith('_kitabuyetu.' + managedHost + '.');
});

it('isolates website drafts and protects live revisions and domain expiry', async () => {
  const a = await setup(),
    b = await setup();
  await rawQuery('INSERT INTO enterprise_domains (organization_id,hostname,verified_at) VALUES ($1,$2,now())', [
    a.organizationId,
    host,
  ]);
  const site: Site = { headline: 'Community day', intro: '', layout: 'cards', events: [], campaign: '' };
  const save = { organizationId: a.organizationId, action: 'save', revision: 0, site } as const;
  await siteSettings(a, save);
  expect((await publicEntry(host))?.site).toBeNull();
  expect((await siteSettings(b)).draft).toBeNull();
  await expect(siteSettings(b, save)).rejects.toThrow();
  await expect(siteSettings(a, save)).rejects.toThrow(/changed/);
  await expect(
    siteSettings(a, { ...save, revision: 1, action: 'publish', site: { ...site, campaign: 'missing' } }),
  ).rejects.toThrow(/campaign/);
  await siteSettings(a, { ...save, revision: 1, action: 'publish' });
  await siteSettings(a, { ...save, revision: 2, site: { ...site, headline: 'Unpublished' } });
  expect((await publicEntry(host))?.site).toEqual(site);
  await rawQuery("UPDATE enterprise_domains SET verified_at=now()-interval '91 days'");
  expect(await publicEntry(host)).toBeNull();
  await rawQuery('UPDATE enterprise_domains SET verified_at=now()');
  await siteSettings(a, { organizationId: a.organizationId, revision: 3, action: 'unpublish' });
  expect((await publicEntry(host))?.site).toBeNull();
  expect((await siteSettings(a)).draft?.headline).toBe('Unpublished');
});

it('only exposes active donations and timely event links', async () => {
  const a = await setup();
  const g = await createTestGroup('chairperson');
  await rawQuery('INSERT INTO enterprise_domains (organization_id,hostname,verified_at) VALUES ($1,$2,now())', [
    a.organizationId,
    host,
  ]);
  await rawQuery(
    `INSERT INTO campaigns(group_id,title,slug,account_code,story,target_amount,status,created_by,reviewed_by,reviewed_at)
 VALUES ($1,'Water','water-test','CH123456','Story',50000,'active',$2,$2,now())`,
    [g.groupId, g.officerId],
  );
  const future: Site['events'][number] = {
    kind: 'Webinar',
    title: 'Water day',
    venue: '',
    action: 'Get tickets',
    start: '2099-01-01T10:00:00Z',
    end: '2099-01-01T11:00:00Z',
    url: 'https://example.org/buy',
    replay: 'https://example.org/watch',
  };
  await siteSettings(a, {
    organizationId: a.organizationId,
    revision: 0,
    action: 'publish',
    site: {
      campaign: 'water-test',
      headline: 'Join us',
      intro: '',
      layout: 'list',
      events: [future, { ...future, start: '2020-01-01T10:00:00Z', end: '2020-01-01T11:00:00Z' }],
    },
  });
  const site = (await publicEntry(host))?.site;
  expect(site?.campaign).toBe('water-test');
  expect(site?.events[0].replay).toBe('');
  expect(site?.events[1].url).toBe('');
  await rawQuery("UPDATE campaigns SET ends_at=now()-interval '1 second' WHERE slug='water-test'");
  expect((await publicEntry(host))?.site?.campaign).toBe('');
});
it('applies coordinator identity, version checks and strict content validation at the site API', async () => {
  const a = await setup(),
    b = await setup();
  const headers = backofficeHeaders({ ...a, platformRole: 'organization_coordinator' });
  const path = '/api/admin/organization/site';
  const send = (body: object) => postSite(buildRequest(path, { method: 'POST', headers, body }));
  const draft = {
    action: 'save',
    organizationId: a.organizationId,
    revision: 0,
    site: { headline: 'Welcome', intro: '', layout: 'cards', events: [], campaign: '' },
  };
  expect((await send({ ...draft, organizationId: b.organizationId })).status).toBe(403);
  expect((await send({ ...draft, site: { ...draft.site, html: 'embed' } })).status).toBe(400);
  expect((await send(draft)).status).toBe(200);
  expect((await send(draft)).status).toBe(409);
  const res = await getSite(buildRequest(path, { headers }));
  expect((await res.json()).data).toMatchObject({ organizationId: a.organizationId, revision: 1, live: false });
});

it('keeps each client’s CMS prices, publication and dashboard independent of subscriptions', async () => {
  const a = await setup(),
    b = await setup();
  const site: Site = {
    headline: 'Our shop',
    intro: '',
    campaign: '',
    events: [],
    layout: 'cards',
    products: [{ name: 'Shirt', description: '', photo: '', available: true, price: '500' }],
    whatsapp: '+254712345678',
  };
  const other = 'shop.example.org';
  await rawQuery(
    'INSERT INTO enterprise_domains (organization_id,hostname,verified_at) VALUES ($1,$2,now()),($3,$4,now())',
    [a.organizationId, host, b.organizationId, other],
  );
  const fees = () =>
    rawQuery('SELECT organization_id,monthly_fee FROM organization_subscriptions ORDER BY organization_id');
  const before = await fees();
  const live = await siteSettings(a, { organizationId: a.organizationId, revision: 0, action: 'publish', site });
  expect(live.changed).toBe(false);
  expect(live.updatedAt).toBeTruthy();
  const revised = { ...site, products: [{ ...site.products![0], price: '250.75' }] };
  const draft = await siteSettings(a, { organizationId: a.organizationId, revision: 1, action: 'save', site: revised });
  expect(draft.changed).toBe(true);
  expect(draft.published).toEqual(site);
  expect((await publicEntry(host))?.site).toEqual(site);
  expect((await publicEntry(other))?.site).toBeNull();
  expect((await siteSettings(b)).published).toBeNull();
  await siteSettings(a, { organizationId: a.organizationId, revision: 2, action: 'publish', site: revised });
  expect((await publicEntry(host))?.site).toEqual(revised);
  expect(await fees()).toEqual(before);
});

it('serves only explicitly pinned external public content and revokes it on unpublish or expiry', async () => {
  const { GET: externalGet } = await import('@/app/api/public/enterprise-sites/[hostname]/route');
  const a = await setup(),
    b = await setup();
  const original = process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS;
  const read = (origin?: string) =>
    externalGet(
      new Request(`https://www.kitabuyetu.co.ke/api/public/enterprise-sites/${host}`, {
        headers: origin ? { Origin: origin } : {},
      }),
      { params: Promise.resolve({ hostname: host }) },
    );
  try {
    process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = '';
    expect((await read()).status).toBe(404);
    await assignOrganizationPlan(a.organizationId, 'premium_plus', a.userId, { custom: { monthlyFee: 0 } });
    await rawQuery('INSERT INTO enterprise_domains (organization_id,hostname,verified_at) VALUES ($1,$2,now())', [
      a.organizationId,
      host,
    ]);
    process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = `${host}=${a.organizationId}`;
    const site: Site = {
      headline: 'Approved',
      intro: 'Public introduction',
      layout: 'cards',
      events: [],
      campaign: '',
    };
    await siteSettings(a, { organizationId: a.organizationId, revision: 0, action: 'save', site });
    expect((await read()).status).toBe(404);
    await siteSettings(a, { organizationId: a.organizationId, revision: 1, action: 'publish', site });
    const response = await read(`https://${host}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(`https://${host}`);
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(response.headers.get('Vary')).toContain('Origin');
    expect((await read('https://different.example.org')).headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect((await read()).headers.get('Access-Control-Allow-Origin')).toBeNull();
    // The external site stays on its own host; generic custom-host routing can
    // remain disabled without affecting its pinned and verified public feed.
    delete process.env.ENTERPRISE_PLATFORM_HOSTS;
    expect(await publicEntry(host)).toBeNull();
    expect(await publicEntry(host, b.organizationId)).toBeNull();
    expect(await publicBrand(host)).toMatchObject({ name: expect.any(String) });
    const independent = await read(`https://${host}`);
    expect(independent.status).toBe(200);
    expect(independent.headers.get('Access-Control-Allow-Origin')).toBe(`https://${host}`);
    expect(await independent.json()).toEqual(await response.clone().json());
    const payload = await response.json();
    expect(payload).toEqual({ hostname: host, brand: { name: expect.any(String) }, site });
    expect(JSON.stringify(payload)).not.toContain(a.organizationId);
    await siteSettings(a, {
      organizationId: a.organizationId,
      revision: 2,
      action: 'save',
      site: { ...site, headline: 'Private draft' },
    });
    expect((await (await read()).json()).site.headline).toBe('Approved');
    process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = `${host}=${b.organizationId}`;
    expect((await read()).status).toBe(404);
    expect(await publicBrand(host)).toBeNull();
    process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = `${host}=${a.organizationId}`;
    await rawQuery("UPDATE enterprise_domains SET verified_at=now()-interval '91 days' WHERE organization_id=$1", [
      a.organizationId,
    ]);
    expect((await read()).status).toBe(404);
    await rawQuery('UPDATE enterprise_domains SET verified_at=now() WHERE organization_id=$1', [a.organizationId]);
    await siteSettings(a, { organizationId: a.organizationId, revision: 3, action: 'unpublish' });
    const unpublished = await read(`https://${host}`);
    expect(unpublished.status).toBe(404);
    expect(unpublished.headers.get('Access-Control-Allow-Origin')).toBeNull();
  } finally {
    if (original === undefined) delete process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS;
    else process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = original;
  }
});

it('permits an actual super-admin to prepare only an explicitly pinned external CMS and domain', async () => {
  const a = await setup(),
    b = await setup();
  process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS = host + '=' + a.organizationId;
  const scope = (id: string) => ({ params: Promise.resolve({ id }) });
  const admin = backofficeHeaders({ userId: b.userId, platformRole: 'super_admin' });
  const path = '/api/admin/organizations/' + a.organizationId;
  const read = (headers = admin) => buildRequest(path + '/site', { headers });
  const send = (body: object) =>
    externalPost(buildRequest(path + '/site', { method: 'POST', headers: admin, body }), scope(a.organizationId));
  const domain = (body: object) =>
    adminPost(buildRequest(path + '/domains', { method: 'POST', headers: admin, body }), scope(a.organizationId));
  expect((await externalGet(read(), scope(a.organizationId))).status).toBe(403);
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [b.userId]);
  expect((await externalGet(read(), scope(b.organizationId))).status).toBe(403);
  expect(
    (
      await externalGet(
        read({ ...admin, 'x-organization-id': b.organizationId, 'x-organization-locked': 'true' }),
        scope(a.organizationId),
      )
    ).status,
  ).toBe(403);
  expect((await domain({ action: 'request', hostname: 'wrong.example.org' })).status).toBe(403);
  expect((await domain({ action: 'request', hostname: host })).status).toBe(200);
  expect((await externalGet(read(), scope(a.organizationId))).status).toBe(200);
  const site = { headline: 'Welcome', intro: '', layout: 'cards', events: [], campaign: '' };
  expect((await send({ action: 'save', organizationId: b.organizationId, revision: 0, site })).status).toBe(403);
  expect((await send({ action: 'save', organizationId: a.organizationId, revision: 0, site })).status).toBe(200);
  expect((await send({ action: 'save', organizationId: a.organizationId, revision: 0, site })).status).toBe(409);
  expect((await siteSettings(a)).live).toBe(false);
  expect((await siteSettings(b)).draft).toBeNull();
  expect(await publicEntry(host)).toBeNull();
  await assignOrganizationPlan(a.organizationId, 'starter', a.userId);
  expect((await externalGet(read(), scope(a.organizationId))).status).toBe(403);
});
