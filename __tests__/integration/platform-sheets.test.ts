import { syncWorkbook } from '@/lib/services/platform-sheets';
import { createTestOrganization } from './helpers/fixtures';
import { resetDatabase } from './helpers/cleanup';
import { rawQuery } from './helpers/db';
jest.mock('@vercel/oidc', () => ({ getVercelOidcToken: async () => 'mock-jwt' }));
const original = process.env;
const originalFetch = global.fetch;
const names = ['Customer Success', 'Management & Finance', 'Marketing'];
const headers = [
  ['Organisation ID', 'Organisation', 'Health', 'Score / 100', 'Setup (%)', 'Inactive', 'Checked (UTC)'],
  ['Organisation ID', 'Plan', 'Trial ends (UTC)', 'Paid until (UTC)', 'Invoices settled', 'Invoices for review'],
  ['Draft status', 'Eligibility', 'Latest reply', 'Prospects'],
];
let writes: string[] = [];
let mismatch = false;
beforeEach(async () => {
  await resetDatabase();
  writes = [];
  mismatch = false;
  process.env = {
    ...original,
    PLATFORM_SHEETS_ENABLED: 'true',
    KY_SHEETS_PROVIDER: 'projects/123/locations/global/workloadIdentityPools/ky-preview/providers/vercel',
    KY_SHEETS_SERVICE_ACCOUNT: 'kitabu-yetu-sheets@test-project.iam.gserviceaccount.com',
    KY_SHEETS_SUCCESS_ID: 'a'.repeat(30),
    KY_SHEETS_FINANCE_ID: 'b'.repeat(30),
    KY_SHEETS_MARKETING_ID: 'c'.repeat(30),
  };
  global.fetch = jest.fn(async (input, opts) => {
    const url = String(input);
    if (url.includes('sts.googleapis')) return Response.json({ access_token: 'exchange' });
    if (url.includes('iamcredentials')) return Response.json({ accessToken: 'scoped' });
    if (url.endsWith(':batchUpdate')) {
      writes.push(String(opts?.body));
      return Response.json({});
    }
    const i = ['a', 'b', 'c'].findIndex((s) => url.includes(s.repeat(30)));
    return Response.json({
      sheets: [
        {
          properties: { sheetId: 42, title: names[i], gridProperties: { rowCount: 1000 } },
          data: [
            {
              rowData: [
                {
                  values: (mismatch ? ['wrong'] : headers[i]).map((stringValue) => ({
                    userEnteredValue: { stringValue },
                  })),
                },
              ],
            },
          ],
        },
      ],
    });
  });
});
afterEach(() => {
  process.env = original;
  global.fetch = originalFetch;
});
afterAll(resetDatabase);
it('replaces owned columns deterministically and writes literal names', async () => {
  const { organizationId: id } = await createTestOrganization();
  await rawQuery("UPDATE organizations SET name='=1+2' WHERE id=$1", [id]);
  for (const book of ['success', 'success', 'finance', 'marketing']) await syncWorkbook({ book });
  expect(writes[0]).toEqual(writes[1]);
  expect(writes[0]).toContain('"stringValue":"=1+2"');
  expect(writes[2]).toContain(id);
  expect(writes[2]).not.toContain('=1+2');
  expect(writes[3]).not.toContain(id);
  await rawQuery('UPDATE organizations SET is_active=false WHERE id=$1', [id]);
  await syncWorkbook({ book: 'success' });
  expect(JSON.parse(writes[4]).requests[0].updateCells).toMatchObject({
    range: { startRowIndex: 1, endRowIndex: 1000, endColumnIndex: 7 },
    rows: [],
  });
});
it('guards disabled, duplicated and mislabelled destinations', async () => {
  process.env.PLATFORM_SHEETS_ENABLED = 'false';
  await syncWorkbook({ book: 'success' });
  process.env.PLATFORM_SHEETS_ENABLED = 'true';
  process.env.KY_SHEETS_FINANCE_ID = process.env.KY_SHEETS_SUCCESS_ID;
  await expect(syncWorkbook({ book: 'success' })).rejects.toThrow('configuration');
  expect(global.fetch).not.toHaveBeenCalled();
  process.env.KY_SHEETS_FINANCE_ID = 'b'.repeat(30);
  mismatch = true;
  await expect(syncWorkbook({ book: 'success' })).rejects.toThrow('verification');
  expect(writes).toHaveLength(0);
});
it('redacts authentication failures', async () => {
  global.fetch = jest.fn().mockRejectedValue(Error('secret'));
  await expect(syncWorkbook({ book: 'finance' })).rejects.toThrow(/^Sheets finance failed at authentication$/);
});
