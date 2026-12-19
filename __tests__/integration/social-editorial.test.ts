import { encodeSignatureHeader, SIGNATURE_HEADER_NAME } from '@sanity/webhook';
import { POST } from '@/app/api/v1/webhooks/social/route';
import { review, runEditorial } from '@/lib/services/social-editorial';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
import { createOrgCoordinator } from './helpers/fixtures';

const env = process.env;
const original = global.fetch;
let rev = 'rev1';
let sent = 0;
let timeout = false;
beforeEach(async () => {
  await resetDatabase();
  await rawQuery('TRUNCATE social_sources CASCADE');
  rev = 'rev1';
  sent = 0;
  timeout = false;
  process.env = {
    ...env,
    KY_SOCIAL_ENABLED: 'true',
    KY_SOCIAL_SANITY_SECRET: 'secret',
    NEXT_PUBLIC_SANITY_PROJECT_ID: 'test',
    KY_SOCIAL_OPENAI_KEY: 'mock',
    KY_SOCIAL_HANDOFF_ENABLED: 'true',
    KY_SOCIAL_ZAPIER_HOOK: 'https://hooks.zapier.com/hooks/catch/123/mock/',
  };
  global.fetch = jest.fn(async (input) => {
    if (String(input).includes('sanity.io'))
      return Response.json({ result: { _rev: rev, title: 'Synthetic', slug: 'test' } });
    if (String(input).includes('openai.com'))
      return Response.json({
        choices: [
          { message: { content: JSON.stringify({ facebook: 'F', linkedin: 'L', instagram: 'I', youtube: 'Y' }) } },
        ],
      });
    if (String(input).includes('zapier.com')) {
      sent++;
      if (timeout) throw Error('timeout');
      return Response.json({ status: 'success' });
    }
    throw Error('Unexpected URL');
  });
});
afterEach(() => {
  global.fetch = original;
  process.env = env;
});
afterAll(async () => {
  await rawQuery('TRUNCATE social_sources CASCADE');
  await resetDatabase();
});
async function webhook(secret = 'secret', ts = Date.now()) {
  const body = JSON.stringify({ _id: 'article', _rev: 'rev1', _type: 'post' });
  return POST(
    new Request('https://example.org', {
      method: 'POST',
      body,
      headers: { [SIGNATURE_HEADER_NAME]: await encodeSignatureHeader(body, ts, secret) },
    }),
  );
}
async function setup() {
  expect((await webhook()).status).toBe(202);
  await webhook();
  const sources = await rawQuery<{ id: string }>('SELECT id FROM social_sources');
  expect(sources).toHaveLength(1);
  await runEditorial({ step: 'generate', id: sources[0].id });
  await runEditorial({ step: 'generate', id: sources[0].id });
  const rows = await rawQuery<{ id: string; version: number; channel: string }>(
    'SELECT id,version,channel FROM social_drafts',
  );
  expect(rows).toHaveLength(4);
  return rows;
}
it('rejects forged and expired webhook payloads', async () => {
  expect((await webhook('wrong')).status).toBe(401);
  expect((await webhook('secret', Date.now() - 400000)).status).toBe(401);
  expect(await rawQuery('SELECT id FROM social_sources')).toHaveLength(0);
});
it('requires a second reviewer after edits and blocks stale or duplicate export', async () => {
  const [draft] = await setup();
  const actor = await createOrgCoordinator(),
    other = await createOrgCoordinator();
  const old = { id: draft.id, version: 1 };
  expect(await review({ ...old, action: 'export' }, actor)).toBeNull();
  await review(
    { ...old, action: 'edit', copy: '=1+1', media: 'https://cdn.sanity.io/files/test/production/video.mp4' },
    actor,
  );
  expect(await review({ ...old, action: 'approve' }, other)).toBeNull();
  const [next] = await rawQuery<{ id: string; version: number }>(
    'SELECT id,version FROM social_drafts WHERE version=2',
  );
  expect(await review({ ...next, action: 'approve' }, actor)).toBeNull();
  expect(await review({ ...next, action: 'approve' }, other)).toBeTruthy();
  rev = 'rev2';
  await expect(review({ ...next, action: 'export' }, actor)).rejects.toThrow();
  rev = 'rev1';
  expect((await review({ ...next, action: 'export' }, actor))?.csv).toContain("'=1+1");
  expect(await review({ ...next, action: 'handoff' }, actor)).toBeNull();
  expect(sent).toBe(0);
});
it.each([false, true])('does not repeat a Zapier handoff after timeout=%s', async (fail) => {
  const rows = await setup();
  const actor = await createOrgCoordinator();
  const id = rows.find((r) => r.channel === 'linkedin')!.id;
  const input = { id, version: 1 };
  expect(await review({ ...input, action: 'handoff' }, actor)).toBeNull();
  await review({ ...input, action: 'approve' }, actor);
  await review({ ...input, action: 'handoff' }, actor);
  timeout = fail;
  for (let i = 0; i < 2; i++) {
    const result = runEditorial({ step: 'handoff', id });
    if (fail) await expect(result).rejects.toThrow();
    else await result;
  }
  expect(sent).toBe(1);
});

it('queues private reviews without handing off and refuses a revoked administrator', async () => {
  Object.assign(process.env, {
    PLATFORM_CLICKUP_ENABLED: 'true',
    CLICKUP_MARKETING_LIST: '123',
    PLATFORM_SLACK_ENABLED: 'true',
    KY_SLACK_MARKETING_CHANNEL: 'C00000001',
  });
  await setup();
  const jobs = await rawQuery(
    "SELECT payload->>'step' AS step,count(*)::int AS n FROM job_queue WHERE type='social_editorial' GROUP BY 1 ORDER BY 1",
  );
  expect(jobs).toEqual([
    { step: 'clickup', n: 4 },
    { step: 'generate', n: 1 },
    { step: 'slack', n: 4 },
  ]);
  const { GET } = await import('@/app/api/admin/social/route');
  const { backofficeHeaders, buildRequest } = await import('./helpers/request');
  const userId = await createOrgCoordinator();
  const headers = backofficeHeaders({ userId, platformRole: 'super_admin' });
  const read = () => GET(buildRequest('/api/admin/social', { headers }));
  expect((await read()).ok).toBe(false);
  await rawQuery("UPDATE members SET platform_role='super_admin' WHERE id=$1", [userId]);
  expect((await read()).ok).toBe(true);
  expect(sent).toBe(0);
});
