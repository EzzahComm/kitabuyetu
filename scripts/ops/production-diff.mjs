import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const hosts = ['kitabuyetu.co.ke', 'www.kitabuyetu.co.ke'];
const sha = /^[a-f0-9]{40}$/;

// Compare with what actually serves both aliases. A prior main run may have
// failed or been superseded, so HEAD^ and the push event's before are unsafe.
export async function docsOnly(env, request = fetch, cwd = process.cwd()) {
  try {
    if (env.FORCE_BUILD === '1' || env.GITHUB_RUN_ATTEMPT !== '1' || !sha.test(env.GITHUB_SHA)) return false;
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    if (git('rev-parse', 'HEAD').trim() !== env.GITHUB_SHA) return false;
    const deployments = await Promise.all(
      hosts.map(async (host) => {
        const response = await request(
          'https://api.vercel.com/v13/deployments/' + host + '?teamId=' + encodeURIComponent(env.VERCEL_ORG_ID),
          {
            headers: { Authorization: 'Bearer ' + env.VERCEL_TOKEN },
            redirect: 'error',
            signal: AbortSignal.timeout(6000),
          },
        );
        if (!response.ok) throw new Error('Lookup failed');
        const d = await response.json();
        if (
          !d.id ||
          !env.VERCEL_PROJECT_ID ||
          (d.projectId ?? d.project?.id) !== env.VERCEL_PROJECT_ID ||
          d.readyState !== 'READY' ||
          d.target !== 'production' ||
          d.aliasError ||
          d.meta?.githubCommitRef !== 'main' ||
          !sha.test(d.meta.githubCommitSha) ||
          (d.meta.githubOrg + '/' + d.meta.githubRepo).toLowerCase() !== 'ezzahcomm/kitabuyetu'
        )
          throw new Error('Unverified production');
        return d;
      }),
    );
    const [a, b] = deployments;
    const base = a.meta.githubCommitSha;
    if (a.id !== b.id || base !== b.meta.githubCommitSha) return false;
    git('merge-base', '--is-ancestor', base, 'HEAD');
    const paths = git('diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--').split('\0');
    if (paths.pop() !== '' || !paths.length) return false;
    return paths.every((p) => /^(?:README\.md|AGENTS\.md|docs\/[a-zA-Z0-9_./-]+\.md)$/.test(p));
  } catch {
    // A shallow checkout, permissions issue or timeout must never hide a release.
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write((await docsOnly(process.env)) ? 'docs-only' : 'build');
}
