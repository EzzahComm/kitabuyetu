type Membership = {
  id: string;
  programId: string;
  groupId: string;
  groupName: string;
  acceptedAt: string | Date;
  source: string;
};
type Config = { sheetId: string; accessToken: string };
type Fetch = typeof fetch;

/** The caller serializes exports for this sheet and checks access in the database. */
export async function appendOnboardingIfMissing(
  config: Config,
  row: Membership,
  request: Fetch = fetch,
): Promise<'added' | 'exists'> {
  if (!/^[a-zA-Z0-9_-]+$/.test(config.sheetId)) throw new Error('Invalid onboarding spreadsheet ID');
  if (!config.accessToken) throw new Error('Google authentication returned no access token');
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${config.sheetId}/values/`;
  const headers = { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' };
  const existing = await request(`${base}${encodeURIComponent('Onboarding!A2:A')}`, {
    headers,
    signal: AbortSignal.timeout(2500),
  });
  if (!existing.ok) throw new Error(`Google Sheets lookup failed (${existing.status})`);
  const result = (await existing.json()) as { values?: unknown[][] };
  if (result.values?.some((cells) => cells[0] === row.id)) return 'exists';
  const response = await request(
    `${base}${encodeURIComponent('Onboarding!A:F')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({
        values: [
          [row.id, row.programId, row.groupId, row.groupName, new Date(row.acceptedAt).toISOString(), row.source],
        ],
      }),
    },
  );
  if (!response.ok) throw new Error(`Google Sheets append failed (${response.status})`);
  return 'added';
}
