import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const live = 'https://kitabuyetu.co.ke';
const candidate = /^https:\/\/kitabuyetu-[a-z0-9]+-ezzahcomm-kitabu-yetu\.vercel\.app$/;

function request(base, path, method) {
  const args = [base + path];
  const protectedBuild = base !== live;
  if (protectedBuild) args.push('--');
  args.push('--silent', '--show-error', '--max-time', '20', '--request', method, '--write-out', '\n%{http_code}');
  const output = execFileSync(protectedBuild ? 'vercel' : 'curl', protectedBuild ? ['curl', ...args] : args, {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
    timeout: 45000,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd();
  const split = output.lastIndexOf('\n');
  return { status: Number(output.slice(split + 1)), body: output.slice(0, split) };
}

const checks = [
  [
    '/api/health',
    200,
    (body) => {
      const result = JSON.parse(body);
      return result.app === 'kitabuyetu' && result.status === 'ok';
    },
  ],
  [
    '/api/v1/jurisdictions/counties',
    200,
    (body) => {
      const { data } = JSON.parse(body);
      return Array.isArray(data) && data.length === 47 && new Set(data.map((c) => c.code)).size === 47;
    },
  ],
  ['/', 200, (body) => /<title>[^<]*Kitabu Yetu/i.test(body)],
  [
    '/welfare-yetu',
    200,
    (body) => body.includes('href="/register?product=welfare"') && body.includes('href="/login?product=welfare"'),
  ],
  // A database outage can produce a 200 response with a fallback instead of the jobs board.
  [
    '/jobs',
    200,
    (body) => body.includes('Search roles') && !/(?:vacancies|External jobs) are temporarily unavailable/i.test(body),
  ],
  [
    '/careers',
    200,
    (body) =>
      body.includes('Open Positions') &&
      body.includes('href="/jobs"') &&
      !body.includes('Open roles are temporarily unavailable'),
  ],
  [
    '/opportunities',
    200,
    (body) =>
      body.includes('aria-label="Explore opportunities"') &&
      body.includes('href="/jobs"') &&
      !body.includes('Some listings are temporarily unavailable'),
  ],
  ['/api/cron', 401, (body) => JSON.parse(body).error === 'Unauthorized', 'POST'],
];

export async function verify(base, read = request, wait = sleep) {
  if (base !== live && !candidate.test(base)) throw new Error('Unexpected release host');
  for (const [path, expected, valid, method = 'GET'] of checks) {
    const attempts = path === '/api/health' ? 4 : 1;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const { status, body } = read(base, path, method);
        if (status === expected && valid(body)) break;
      } catch {
        // Never include the response, child process environment or credentials in CI logs.
      }
      if (attempt === attempts) throw new Error('Release smoke check failed for ' + path);
      await wait(5000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (target !== '--live' && !candidate.test(target)) throw new Error('Expected a Kitabu Yetu deployment URL');
  await verify(target === '--live' ? live : target);
  console.log(
    'Health, county data, landing page, jobs, careers, opportunities and unauthenticated cron denial passed.',
  );
}
