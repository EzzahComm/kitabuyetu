import { getVercelOidcToken } from '@vercel/oidc';
import { z } from 'zod/v3';
import { withAdminDb } from '@/lib/db';
import { getSheetsAccessToken } from '@/lib/enterprise-integration/google-oidc';

const names = ['success', 'finance', 'marketing'] as const;
const tabs = ['Customer Success', 'Management & Finance', 'Marketing'];
const headers = [
  ['Organisation ID', 'Organisation', 'Health', 'Score / 100', 'Setup (%)', 'Inactive', 'Checked (UTC)'],
  ['Organisation ID', 'Plan', 'Trial ends (UTC)', 'Paid until (UTC)', 'Invoices settled', 'Invoices for review'],
  ['Draft status', 'Eligibility', 'Latest reply', 'Prospects'],
];
const queries = {
  success: `SELECT o.id,o.name,h.band,h.score,h.progress,h.inactive,h.checked_at
 FROM organizations o LEFT JOIN enterprise_customer_health h ON h.organization_id=o.id
 WHERE o.is_active AND EXISTS(SELECT FROM organization_subscriptions s WHERE s.organization_id=o.id AND s.status='active')
 ORDER BY o.id LIMIT 5001`,
  finance: `SELECT o.id,s.plan_type,c.trial_ends_at,c.paid_until,
 count(i.reference) FILTER(WHERE i.settled_at IS NOT NULL)::int AS settled,
 count(i.reference) FILTER(WHERE i.review_required)::int AS review
 FROM organizations o JOIN organization_subscriptions s ON s.organization_id=o.id AND s.status='active'
 LEFT JOIN enterprise_coverage c ON c.organization_id=o.id LEFT JOIN enterprise_invoices i ON i.organization_id=o.id
 WHERE o.is_active GROUP BY o.id,s.plan_type,c.trial_ends_at,c.paid_until ORDER BY o.id LIMIT 5001`,
  marketing: `SELECT d.status,d.eligibility,coalesce(r.intent,'No reply') AS reply,count(*)::int AS prospects
 FROM enterprise_outreach_drafts d LEFT JOIN LATERAL (SELECT intent FROM enterprise_outreach_inbox_messages
 WHERE draft_id=d.id ORDER BY received_at DESC,id DESC LIMIT 1) r ON true GROUP BY 1,2,3 ORDER BY 1,2,3`,
};
async function api(url: string, token?: string, data?: object) {
  const res = await fetch(url, {
    method: data ? 'POST' : 'GET',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(3500),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw Error();
  return res.json();
}
async function access() {
  const provider = z
    .string()
    .regex(/^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/)
    .parse(process.env.KY_SHEETS_PROVIDER);
  const account = z
    .string()
    .regex(/^(kitabu-yetu-sheets|onboarding-tracker)@[a-z0-9-]+\.iam\.gserviceaccount\.com$/)
    .parse(process.env.KY_SHEETS_SERVICE_ACCOUNT);
  if (account.startsWith('onboarding-tracker@')) {
    const match =
      /^projects\/(\d+)\/locations\/global\/workloadIdentityPools\/([a-z0-9-]+)\/providers\/([a-z0-9-]+)$/.exec(
        provider,
      );
    if (!match) throw Error('Invalid Google provider');
    return getSheetsAccessToken(account, match[1], match[2], match[3]);
  }
  const sts = await api('https://sts.googleapis.com/v1/token', undefined, {
    audience: '//iam.googleapis.com/' + provider,
    grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
    subjectToken: await getVercelOidcToken(),
  });
  const result = await api(
    'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + account + ':generateAccessToken',
    z.string().min(1).parse(sts.access_token),
    { scope: ['https://www.googleapis.com/auth/spreadsheets'], lifetime: '600s' },
  );
  return z.string().min(1).parse(result.accessToken);
}
function cell(value: unknown) {
  if (value == null) return {};
  const userEnteredValue =
    typeof value === 'number'
      ? { numberValue: value }
      : typeof value === 'boolean'
        ? { boolValue: value }
        : { stringValue: value instanceof Date ? value.toISOString() : String(value) };
  return { userEnteredValue };
}

export async function syncWorkbook(payload: unknown) {
  const { book, healthCheck } = z
    .object({ book: z.enum(names), healthCheck: z.literal(true).optional() })
    .strict()
    .parse(payload);
  if (process.env.PLATFORM_SHEETS_ENABLED !== 'true' && !healthCheck) return { message: 'Sheets disabled' };
  const index = names.indexOf(book);
  let stage = 'configuration';
  try {
    const ids = names.map((n) =>
      z
        .string()
        .regex(/^[\w-]{20,120}$/)
        .parse(process.env['KY_SHEETS_' + n.toUpperCase() + '_ID']),
    );
    if (new Set(ids).size !== 3) throw Error();
    stage = 'authentication';
    const token = await access();
    stage = 'destination verification';
    const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + ids[index];
    const tab = tabs[index];
    const range = encodeURIComponent("'" + tab + "'!1:1");
    const meta = await api(
      base +
        '?ranges=' +
        range +
        '&fields=sheets(properties(sheetId,title,gridProperties(rowCount)),data(rowData(values(userEnteredValue))))',
      token,
    );
    const sheet = meta.sheets[0];
    const { sheetId, title, gridProperties } = sheet.properties;
    const actual = sheet.data[0].rowData[0].values.map(
      (c: { userEnteredValue?: { stringValue?: string } }) => c.userEnteredValue?.stringValue,
    );
    if (
      title !== tab ||
      !Number.isInteger(sheetId) ||
      !Number.isInteger(gridProperties.rowCount) ||
      JSON.stringify(actual) !== JSON.stringify(headers[index])
    )
      throw Error();
    if (healthCheck) return { message: 'Sheets ' + book + ' authentication and header verified' };
    stage = 'source snapshot';
    const rows = await withAdminDb(async (db) => (await db.query({ text: queries[book], rowMode: 'array' })).rows);
    if (rows.length > 5000) throw Error();
    // A single atomic update covers the owned columns and clears obsolete trailing values.
    const requests: object[] = [];
    if (Math.max(2, rows.length + 1) > gridProperties.rowCount)
      requests.push({
        appendDimension: { sheetId, dimension: 'ROWS', length: Math.max(2, rows.length + 1) - gridProperties.rowCount },
      });
    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: Math.max(2, gridProperties.rowCount, rows.length + 1),
          startColumnIndex: 0,
          endColumnIndex: headers[index].length,
        },
        rows: rows.map((row) => ({ values: row.map(cell) })),
        fields: 'userEnteredValue',
      },
    });
    stage = 'batch update';
    if (process.env.PLATFORM_SHEETS_ENABLED !== 'true') throw Error();
    await api(base + ':batchUpdate', token, { requests });
    return { message: 'Sheets ' + book + ' refreshed', rows: rows.length };
  } catch {
    throw Error('Sheets ' + book + ' failed at ' + stage);
  }
}
