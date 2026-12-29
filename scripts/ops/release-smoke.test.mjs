import assert from 'node:assert/strict';
import test from 'node:test';
import { verify } from './release-smoke.mjs';

const candidate = 'https://kitabuyetu-abc123-ezzahcomm-kitabu-yetu.vercel.app';
const routes = {
  '/api/health': { status: 200, body: '{"app":"kitabuyetu","status":"ok"}' },
  '/api/v1/jurisdictions/counties': {
    status: 200,
    body: JSON.stringify({ data: Array.from({ length: 47 }, (_, code) => ({ code })) }),
  },
  '/': { status: 200, body: '<title>Kitabu Yetu</title>' },
  '/welfare-yetu': {
    status: 200,
    body: '<a href="/register?product=welfare">Join</a><a href="/login?product=welfare">Sign in</a>',
  },
  '/jobs': { status: 200, body: 'Search roles No open roles right now' },
  '/careers': { status: 200, body: 'Open Positions <a href="/jobs">Explore all employers</a>' },
  '/opportunities': { status: 200, body: '<nav aria-label="Explore opportunities"><a href="/jobs">Jobs</a></nav>' },
  '/api/cron': { status: 401, body: '{"error":"Unauthorized"}' },
};

test('checks the exact deployment and the public alias, including empty jobs', async () => {
  for (const origin of [candidate, 'https://kitabuyetu.co.ke']) {
    const calls = [];
    await verify(origin, (url, path, method) => {
      calls.push([url, path, method]);
      return routes[path];
    });
    assert.deepEqual(
      calls,
      Object.keys(routes).map((path) => [origin, path, path === '/api/cron' ? 'POST' : 'GET']),
    );
  }
});

test('rejects unexpected origins before making requests', async () => {
  for (const bad of [
    candidate + '.example.com',
    candidate + '/other',
    candidate.replace('kitabuyetu-', 'other-'),
    undefined,
  ])
    await assert.rejects(() => verify(bad), /Unexpected release host/);
});

test('rejects misleading responses and stops immediately without logging content', async () => {
  for (const [badPath, status, body] of [
    ['/api/health', 200, 'secret-response'],
    ['/api/v1/jurisdictions/counties', 200, '{"data":[]}'],
    ['/', 302, '<title>Kitabu Yetu</title>'],
    ['/welfare-yetu', 200, '<a href="/register?product=welfare">Join</a>'],
    ['/jobs', 200, 'Kitabu Yetu vacancies are temporarily unavailable.'],
    ['/jobs', 200, 'Search roles External jobs are temporarily unavailable.'],
    ['/careers', 200, routes['/careers'].body + 'Open roles are temporarily unavailable.'],
    ['/careers', 200, 'Open Positions'],
    ['/opportunities', 200, routes['/opportunities'].body + 'Some listings are temporarily unavailable.'],
    ['/opportunities', 200, '<a href="/jobs">Jobs</a>'],
    ['/api/cron', 401, 'Sign in to Vercel'],
    ['/api/cron', 200, '{}'],
  ]) {
    const calls = [];
    await assert.rejects(
      () =>
        verify(
          candidate,
          (_, path) => {
            calls.push(path);
            return path === badPath ? { status, body } : routes[path];
          },
          () => {},
        ),
      { message: 'Release smoke check failed for ' + badPath },
    );
    assert.equal(calls.at(-1), badPath);
  }
});
