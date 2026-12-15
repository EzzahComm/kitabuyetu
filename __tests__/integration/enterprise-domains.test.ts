import { Resolver } from 'node:dns/promises';
import { assignOrganizationPlan } from '@/lib/services/organization-plan.service';
import { organizationService } from '@/lib/services/organization.service';
import { changeDomain, domainSettings, publicBrand } from '@/lib/services/enterprise-domains';
import { POST, GET } from '@/app/api/admin/organization/domains/route';
import { POST as adminPost, GET as adminGet } from '@/app/api/admin/organizations/[id]/domains/route';
import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { backofficeHeaders, buildRequest } from './helpers/request';

const host = 'portal.example.org';
const prior = process.env.ENTERPRISE_PLATFORM_HOSTS;
const priorManaged = process.env.ENTERPRISE_MANAGED_DOMAIN;
beforeEach(async () => {
  await resetDatabase();
  process.env.ENTERPRISE_PLATFORM_HOSTS = 'www.kitabuyetu.co.ke';
});
afterEach(async () => {
  jest.restoreAllMocks();
  if (prior === undefined) delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  else process.env.ENTERPRISE_PLATFORM_HOSTS = prior;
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
