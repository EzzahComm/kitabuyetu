import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { domainName, entryHost, managedDomainOrganization, safeLogo } from '@/lib/enterprise-host';

const prior = process.env.ENTERPRISE_PLATFORM_HOSTS;
const priorManaged = process.env.ENTERPRISE_MANAGED_DOMAIN;
afterEach(() => {
  if (prior === undefined) delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  else process.env.ENTERPRISE_PLATFORM_HOSTS = prior;
  if (priorManaged === undefined) delete process.env.ENTERPRISE_MANAGED_DOMAIN;
  else process.env.ENTERPRISE_MANAGED_DOMAIN = priorManaged;
});
it('requires explicit routing activation and exact platform aliases', async () => {
  delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  expect(entryHost('portal.example.org')).toBeUndefined();
  process.env.ENTERPRISE_PLATFORM_HOSTS = 'app.example.org';
  expect(entryHost('app.example.org:443')).toBeUndefined();
  expect(entryHost('Portal.Example.org:443')).toBe('portal.example.org');
  for (const invalid of [
    '*.example.org',
    '127.0.0.1',
    'localhost',
    'admin.kitabuyetu.co.ke',
    'a.vercel.app',
    'https://example.org',
    'example.org/path',
    'example.org:8080',
    'app.example.org',
  ])
    expect(domainName(invalid)).toBeNull();
  const req = (path: string) =>
    new NextRequest('https://portal.example.org' + path, { headers: { host: 'portal.example.org' } });
  const response = await proxy(req('/?domain=other.example.org'));
  expect(response.headers.get('x-middleware-rewrite')).toContain('/enterprise-entry?domain=portal.example.org');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect((await proxy(req('/api/admin/organization/branding'))).status).toBe(404);
  expect((await proxy(req('/admin-login'))).status).toBe(404);
});
it('routes only the explicitly configured managed hostname without opening platform routes', async () => {
  const host = 'pilot.kitabuyetu.co.ke';
  const owner = 'b1b28071-abc9-4ccb-ba28-aec8c37538d9';
  process.env.ENTERPRISE_PLATFORM_HOSTS = 'app.example.org';
  process.env.ENTERPRISE_MANAGED_DOMAIN = host + '=invalid';
  expect(domainName(host)).toBeNull();
  process.env.ENTERPRISE_MANAGED_DOMAIN = host + '=' + owner;
  expect(managedDomainOrganization(host)).toBe(owner);
  expect(domainName('other.kitabuyetu.co.ke')).toBeNull();
  expect(entryHost('PILOT.kitabuyetu.co.ke:443')).toBe(host);
  const req = (path: string) => new NextRequest('https://' + host + path, { headers: { host } });
  expect((await proxy(req('/'))).headers.get('x-middleware-rewrite')).toContain('domain=' + host);
  expect((await proxy(req('/admin-login'))).status).toBe(404);
  delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  expect(entryHost(host)).toBe(host);
  expect(entryHost('portal.example.org')).toBeUndefined();
  expect(entryHost('kitabuyetu.vercel.app')).toBeUndefined();
  for (const path of ['/admin-login', '/api/admin/organizations']) {
    const denied = await proxy(req(path));
    expect(denied.status).toBe(404);
    expect(denied.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(denied.headers.get('cache-control')).toBe('private, no-store');
    expect(await denied.text()).toBe('Not Found');
  }
  process.env.ENTERPRISE_MANAGED_DOMAIN = 'www.kitabuyetu.co.ke=' + owner;
  expect(entryHost('www.kitabuyetu.co.ke')).toBeUndefined();
  process.env.ENTERPRISE_MANAGED_DOMAIN = host + '=' + owner;
  process.env.ENTERPRISE_PLATFORM_HOSTS = 'app.example.org,' + host;
  expect(domainName(host)).toBeNull();
  expect(entryHost(host)).toBeUndefined();
});
it('only displays HTTPS logos without embedded credentials', () => {
  expect(safeLogo('http://example.org/logo')).toBeNull();
  expect(safeLogo('https://user@example.org/logo')).toBeNull();
  expect(safeLogo('https://example.org/logo')).toBe('https://example.org/logo');
});
it('allows a small embedded PNG and rejects other embedded image formats', () => {
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  expect(safeLogo(png)).toBe(png);
  expect(safeLogo(png + 'a'.repeat(65536))).toBeNull();
  expect(safeLogo('data:image/svg+xml,<svg/>')).toBeNull();
});
it('keeps managed owners separate and rejects ambiguous addresses', () => {
  const priorExtra = process.env.ENTERPRISE_ADDITIONAL_DOMAINS;
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  try {
    process.env.ENTERPRISE_MANAGED_DOMAIN = 'first.kitabuyetu.co.ke=' + a;
    process.env.ENTERPRISE_ADDITIONAL_DOMAINS = 'second.kitabuyetu.co.ke=' + b;
    expect(managedDomainOrganization('first.kitabuyetu.co.ke')).toBe(a);
    expect(managedDomainOrganization('second.kitabuyetu.co.ke')).toBe(b);
    expect(entryHost('second.kitabuyetu.co.ke')).toBe('second.kitabuyetu.co.ke');
    process.env.ENTERPRISE_ADDITIONAL_DOMAINS += ',first.kitabuyetu.co.ke=' + b;
    expect(managedDomainOrganization('first.kitabuyetu.co.ke')).toBeUndefined();
  } finally {
    if (priorExtra === undefined) delete process.env.ENTERPRISE_ADDITIONAL_DOMAINS;
    else process.env.ENTERPRISE_ADDITIONAL_DOMAINS = priorExtra;
  }
});
