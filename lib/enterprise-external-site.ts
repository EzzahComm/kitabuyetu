import { domainName } from '@/lib/enterprise-host';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Opt-in to expose an already published, verified site's public fields externally.
 * Exact hostname and organization pins prevent another organization inheriting a feed.
 * An unset, malformed or duplicate entry fails closed. */
export function externalSiteOrganization(
  hostname: string,
  configuration = process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS,
) {
  const host = domainName(hostname);
  if (!host || host !== hostname) return null;
  const matches = (configuration ?? '')
    .split(',')
    .map((entry) => entry.trim().split('='))
    .filter(([name]) => name.toLowerCase() === host);
  if (matches.length !== 1) return null;
  const [name, id, extra] = matches[0];
  return name === host && extra === undefined && UUID.test(id ?? '') ? id.toLowerCase() : null;
}

/** Backoffice may prepare only explicitly configured external client websites.
 * Do not infer access from a tenant name or from the existence of an address. */
export function externalSiteHostnames(
  organizationId: string,
  configuration = process.env.ENTERPRISE_EXTERNAL_SITE_DOMAINS,
) {
  if (!UUID.test(organizationId)) return [];
  return [...new Set((configuration ?? '').split(',').map((entry) => entry.trim().split('=')[0]))].filter(
    (host) => externalSiteOrganization(host, configuration) === organizationId.toLowerCase(),
  );
}

/** A CORS response is allowed only for the exact HTTPS origin of a verified,
 * published website. Call only after the public entry and owner pin are checked. */
export function externalSiteCorsOrigin(hostname: string, origin: string | null): string | null {
  const host = domainName(hostname);
  return host === hostname && origin === `https://${hostname}` ? origin : null;
}
