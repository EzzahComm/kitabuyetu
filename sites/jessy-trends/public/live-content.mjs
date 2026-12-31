import { hostname, normalizeFeed, platform } from './content.mjs';

/** The default site is a self-contained static document. The live feed is
 * optional and never requested just because a visitor opened the website. */
export async function requestPublishedFeed({ enabled = false, direct = false, fetcher = fetch, signal } = {}) {
  if (!enabled) return { status: 'static' };
  const controller = signal ? null : new AbortController();
  const timeout = controller ? setTimeout(() => controller.abort(), 4000) : undefined;
  try {
    const endpoint = direct ? `${platform}/api/public/enterprise-sites/${hostname}` : '/api/content';
    const response = await fetcher(endpoint, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: signal ?? controller.signal,
    });
    if (response.status === 404) return { status: 'unpublished' };
    if (!response.ok) return { status: 'unavailable' };
    const feed = normalizeFeed(await response.json());
    return feed ? { status: 'ready', feed } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
