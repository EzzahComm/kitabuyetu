// A frozen serverless instance can hold session slots long after a request.
// Supavisor transaction mode releases the backend at COMMIT/ROLLBACK.
// Admin queries must remain unnamed and must not rely on session state.
export function adminPoolUrl(dsn: string | undefined, vercel: boolean): string | undefined {
  if (!vercel || !dsn) return dsn;
  try {
    const url = new URL(dsn);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname.toLowerCase().endsWith('.pooler.supabase.com') ||
      (url.port && url.port !== '5432') ||
      ['host', 'port', 'hostaddr'].some((key) => url.searchParams.has(key))
    ) {
      return dsn;
    }
    url.port = '6543';
    return url.toString();
  } catch {
    // During next build the runtime database settings may be placeholders.
    return dsn;
  }
}
