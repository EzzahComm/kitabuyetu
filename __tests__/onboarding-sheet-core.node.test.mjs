import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendOnboardingIfMissing } from '../lib/enterprise-integration/onboarding-sheet-core.ts';

const config = { sheetId: 'sheet_123', accessToken: 'test' };
const membership = {
  id: 'm1',
  programId: 'p1',
  groupId: 'g1',
  groupName: 'Test group',
  acceptedAt: '2026-01-01T00:00:00Z',
  source: 'invitation',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('appends only enrollment columns with raw values', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? json({ values: [['other']] }) : json({});
  };
  assert.equal(await appendOnboardingIfMissing(config, membership, fetcher), 'added');
  assert.match(calls[1].url, /valueInputOption=RAW/);
  assert.deepEqual(JSON.parse(calls[1].options.body).values, [
    ['m1', 'p1', 'g1', 'Test group', '2026-01-01T00:00:00.000Z', 'invitation'],
  ]);
});

test('does not append a membership already in the sheet', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return json({ values: [['m1']] });
  };
  assert.equal(await appendOnboardingIfMissing(config, membership, fetcher), 'exists');
  assert.equal(calls, 1);
});

test('reports Google errors without appending', async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return json({}, 429);
  };
  await assert.rejects(appendOnboardingIfMissing(config, membership, fetcher), /lookup failed \(429\)/);
  assert.equal(calls, 1);
});

test('rejects an invalid spreadsheet ID before any network call', async () => {
  let calls = 0;
  await assert.rejects(
    appendOnboardingIfMissing({ ...config, sheetId: '../wrong' }, membership, async () => {
      calls++;
      return json({});
    }),
    /Invalid onboarding spreadsheet ID/,
  );
  assert.equal(calls, 0);
});

test('a retry observes a previously completed append', async () => {
  const sheet = [];
  let appends = 0;
  const fetcher = async (url, options = {}) => {
    if (options.method === 'POST') {
      appends++;
      sheet.push(...JSON.parse(options.body).values);
      return json({});
    }
    return json({ values: sheet.map((row) => [row[0]]) });
  };
  assert.equal(await appendOnboardingIfMissing(config, membership, fetcher), 'added');
  assert.equal(await appendOnboardingIfMissing(config, membership, fetcher), 'exists');
  assert.equal(appends, 1);
});
