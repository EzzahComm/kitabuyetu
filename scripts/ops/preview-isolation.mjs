// Feed redacted Vercel env metadata via stdin. Never print or persist variable values.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const required = [
  'DATABASE_URL',
  'TENANT_DATABASE_URL',
  'JWT_SECRET',
  'CRON_SECRET',
  'WORKER_SECRET',
  'ENCRYPTION_KEY',
  'REDIS_URL',
];
const sensitive =
  /^(?:DATABASE_URL|TENANT_DATABASE_URL|JWT_(?:REFRESH_)?SECRET|CRON_SECRET|WORKER_SECRET|ENCRYPTION_KEY|REDIS_URL|UPSTASH_REDIS_REST_(?:URL|TOKEN)|MPESA_.+|WHATSAPP_.+|TEXTSMS_.+|SMTP_PASSWORD|SANITY_API_WRITE_TOKEN|KY_SOCIAL_.+|CLICKUP_API_TOKEN|KY_SLACK_BOT_TOKEN)$/;

export function inspect(envs, branch = 'preview') {
  if (!Array.isArray(envs) || !branch || envs.some((e) => typeof e?.key !== 'string' || !Array.isArray(e.target)))
    throw Error('Invalid metadata');
  const issues = [];
  const visible = envs.filter((e) => e.target.includes('preview') && (!e.gitBranch || e.gitBranch === branch));
  for (const key of new Set([...required, ...visible.map((e) => e.key).filter((k) => sensitive.test(k))])) {
    const matches = visible.filter((e) => e.key === key);
    const overrides = matches.filter((e) => e.gitBranch === branch);
    const effective = overrides.length ? overrides : matches;
    if (!effective.length) issues.push([key, 'missing']);
    else if (effective.length !== 1) issues.push([key, 'ambiguous']);
    else if (effective[0].target.includes('production')) issues.push([key, 'shared with production']);
  }
  return issues;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const issues = inspect(JSON.parse(readFileSync(0, 'utf8')), process.argv[2] ?? 'preview');
    process.stdout.write(
      JSON.stringify({ scopeCheck: issues.length ? 'blocked' : 'review actual resource identities', issues }, null, 2) +
        '\n',
    );
    if (issues.length) process.exitCode = 1;
  } catch {
    process.stderr.write('Expected a JSON array of key, target and gitBranch metadata.\n');
    process.exitCode = 2;
  }
}
