import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { domainName, entryHost, safeLogo } from '@/lib/enterprise-host';

const prior = process.env.ENTERPRISE_PLATFORM_HOSTS;
afterEach(() => {
  if (prior === undefined) delete process.env.ENTERPRISE_PLATFORM_HOSTS;
  else process.env.ENTERPRISE_PLATFORM_HOSTS = prior;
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
