import { boundedHubPageSize, isHubHttpsUrl, isKitabuHubHost } from '@/lib/hub/policy';

describe('platform-owned hub policy', () => {
  test.each(['www.kitabuyetu.co.ke', 'kitabuyetu.co.ke', 'KITABUYETU.CO.KE'])(
    'allows only canonical host %s',
    (host) => {
      expect(isKitabuHubHost(host)).toBe(true);
    },
  );
  test.each([
    'enterprise.kitabuyetu.co.ke',
    'customer.example.org',
    'kitabuyetu.co.ke.evil.org',
    'evilkitabuyetu.co.ke',
    'localhost',
    'kitabuyetu.co.ke:443',
    '',
  ])('denies non-platform host %s', (host) => {
    expect(isKitabuHubHost(host)).toBe(false);
  });
  test.each([
    'http://reliefweb.int/job',
    'https://user:pass@example.org/',
    'https://localhost/',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://thing.local/',
    'https://example.org:8443/',
    'javascript:alert(1)',
  ])('rejects unsafe URL syntax %s', (url) => {
    expect(isHubHttpsUrl(url)).toBe(false);
  });
  it('accepts official HTTPS URL syntax (not proof of legitimacy)', () => {
    expect(isHubHttpsUrl('https://reliefweb.int/job/123')).toBe(true);
  });
  it('bounds public page sizes', () => {
    expect(boundedHubPageSize(12)).toBe(12);
    for (const input of [0, -1, NaN, Infinity, 1.5, 500]) expect(boundedHubPageSize(input)).toBe(24);
  });
});
