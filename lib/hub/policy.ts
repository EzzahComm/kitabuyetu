/** Kitabu Yetu platform publication policy. No tenant configuration or entitlement. */
export const HUB_HOSTS = ['kitabuyetu.co.ke', 'www.kitabuyetu.co.ke'] as const;

export function isKitabuHubHost(host: string): boolean {
  return HUB_HOSTS.some((allowed) => host.toLowerCase() === allowed);
}

export const HUB_LIMITS = {
  pageSize: 24,
  batchSize: 100,
  maxCandidatesPerRun: 200,
  maxSources: 8,
  requestTimeoutMs: 10_000,
  maxConcurrentRequests: 3,
  rollingVerificationDays: 7,
} as const;

export const HUB_KINDS = [
  'job',
  'grant',
  'consultancy',
  'tender',
  'training',
  'fellowship',
  'event',
  'webinar',
  'news',
  'research',
  'toolkit',
] as const;
export type HubKind = (typeof HUB_KINDS)[number];
export const EXTERNAL_NOTICE =
  'Independently curated external content. Inclusion does not imply partnership, affiliation, sponsorship or endorsement. Confirm details with the original publisher.';

/** Syntax check only: source-specific allowlists, DNS and redirect validation
 * are mandatory in the future collector. Never fetch arbitrary user URLs. */
export function isHubHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !!url.hostname &&
      url.hostname.includes('.') &&
      !/^[0-9.]+$/.test(url.hostname) &&
      !url.hostname.includes(':') &&
      !url.hostname.endsWith('.') &&
      !url.hostname.endsWith('.localhost') &&
      !url.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}

export function boundedHubPageSize(value: number): number {
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, HUB_LIMITS.pageSize) : HUB_LIMITS.pageSize;
}
