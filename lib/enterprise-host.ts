// Only exact platform aliases bypass the custom-domain entry page.
export function platformHosts() {
  const hosts = (process.env.ENTERPRISE_PLATFORM_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!hosts.length) return [];
  const canonical = new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://www.kitabuyetu.co.ke').hostname;
  return [...hosts, canonical, 'www.kitabuyetu.co.ke', 'kitabuyetu.co.ke'];
}
function managedDomains() {
  return [process.env.ENTERPRISE_MANAGED_DOMAIN, ...(process.env.ENTERPRISE_ADDITIONAL_DOMAINS ?? '').split(',')]
    .map((entry) => (entry ?? '').trim().split('='))
    .filter(([hostname]) => hostname);
}

export function managedDomainOrganization(host: string): string | undefined {
  if (!host.endsWith('.kitabuyetu.co.ke') || host === 'www.kitabuyetu.co.ke') return undefined;
  const canonical = new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://www.kitabuyetu.co.ke').hostname;
  if (host === canonical) return undefined;
  const matches = managedDomains().filter(([hostname]) => hostname === host);
  if (matches.length !== 1) return undefined;
  const [, organizationId, extra] = matches[0];
  if (
    extra === undefined &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(organizationId ?? '')
  )
    return organizationId.toLowerCase();
  return undefined;
}

export function canManagePlatformDomain(organizationId: string): boolean {
  return managedDomains().some(
    ([hostname]) =>
      managedDomainOrganization(hostname) === organizationId.toLowerCase() && domainName(hostname) !== null,
  );
}

export function domainName(input: string) {
  const host = input.trim().toLowerCase();
  if (host.length > 230 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  if (
    /(?:^|\.)(?:local|internal|localhost|test|invalid|example|onion|arpa|vercel\.app)$/.test(host) ||
    host === 'kitabuyetu.co.ke' ||
    host === 'www.kitabuyetu.co.ke' ||
    (host.endsWith('.kitabuyetu.co.ke') && !managedDomainOrganization(host)) ||
    platformHosts().includes(host)
  )
    return null;
  return host;
}
export function entryHost(raw: string | null) {
  const hosts = platformHosts();
  const host = (raw ?? '').toLowerCase().replace(/:\d+$/, '');
  if (!hosts.length && !managedDomainOrganization(host)) return undefined;
  if (hosts.includes(host)) return undefined;
  return domainName(host);
}
export type PortalBrand = { name: string; logoUrl: string | null; primaryColor: string | null };
export type DomainRecord = {
  id: string;
  hostname: string;
  challenge: string;
  status: 'pending' | 'verified' | 'expired';
  verifiedAt: string | null;
  expiresAt: string | null;
};
export function safeLogo(url: string | null) {
  if (!url) return null;
  if (url.length <= 65536 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(url)) return url;
  if (url.length > 2048) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
