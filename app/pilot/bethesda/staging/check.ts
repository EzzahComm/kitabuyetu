const project = 'ujxzdiybbdwzkrddchlg';

function matches(value: string | undefined, tenant = false) {
  if (!value) return false;
  try {
    const { hostname, username } = new URL(value);
    const direct = hostname === 'db.' + project + '.supabase.co';
    const pooled = hostname.endsWith('.pooler.supabase.com') && username.endsWith('.' + project);
    return (direct || pooled) && (!tenant || username === (direct ? 'app_tenant' : 'app_tenant.' + project));
  } catch {
    return false;
  }
}

export function stagingReady() {
  return (
    process.env.VERCEL_ENV === 'preview' &&
    matches(process.env.DATABASE_URL) &&
    matches(process.env.TENANT_DATABASE_URL, true)
  );
}
