import { pool } from '@/lib/db';
import { appendOnboardingIfMissing } from './onboarding-sheet-core';
import { getSheetsAccessToken } from './google-oidc';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function syncOnboardingMembership(payload: Record<string, unknown>) {
  if (payload.healthCheck !== true && process.env.ONBOARDING_SHEET_ENABLED !== 'true')
    throw new Error('Onboarding export is disabled');
  const owner = process.env.ONBOARDING_SHEET_OWNER_MEMBER_ID;
  const sheetId = process.env.ONBOARDING_SHEET_ID;
  const clientEmail = process.env.ONBOARDING_SHEET_SERVICE_ACCOUNT_EMAIL;
  const projectNumber = process.env.ONBOARDING_SHEET_GCP_PROJECT_NUMBER;
  const poolId = process.env.ONBOARDING_SHEET_GCP_POOL_ID;
  const providerId = process.env.ONBOARDING_SHEET_GCP_PROVIDER_ID;
  if (
    (payload.healthCheck !== true && (typeof payload.membershipId !== 'string' || !uuid.test(payload.membershipId))) ||
    !owner ||
    !uuid.test(owner) ||
    !sheetId ||
    !/^[a-zA-Z0-9_-]+$/.test(sheetId) ||
    !clientEmail ||
    !projectNumber ||
    !poolId ||
    !providerId
  ) {
    throw new Error('Onboarding export configuration or membership ID is invalid');
  }

  if (payload.healthCheck === true) {
    const accessToken = await getSheetsAccessToken(clientEmail, projectNumber, poolId, providerId);
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/Onboarding!A1%3AF1`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Onboarding sheet health check failed (${response.status})`);
    const data = (await response.json()) as { values?: unknown[][] };
    if (data.values?.[0]?.[0] !== 'Membership ID') throw new Error('Onboarding sheet header is missing');
    return { message: 'Onboarding sheet authentication and read verified' };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize all writes from this integration to avoid concurrent duplicate appends.
    await client.query("SET LOCAL lock_timeout = '1s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`onboarding-sheet:${sheetId}`]);
    const { rows } = await client.query<{
      id: string;
      programId: string;
      groupId: string;
      groupName: string;
      acceptedAt: Date;
      source: string;
    }>(
      `SELECT pm.id, pm.program_id AS "programId", pm.group_id AS "groupId", g.name AS "groupName",
              pm.accepted_at AS "acceptedAt", pm.source
       FROM program_memberships pm JOIN programs p ON p.id = pm.program_id
       JOIN organizations o ON o.id = p.organization_id JOIN groups g ON g.id = pm.group_id
       JOIN members owner ON owner.id = $2 AND owner.is_active
       WHERE pm.id = $1 AND pm.status = 'active' AND pm.accepted_at IS NOT NULL
         AND o.is_active AND (owner.platform_role = 'super_admin' OR EXISTS (
           SELECT 1 FROM organization_members om WHERE om.organization_id = o.id
             AND om.member_id = owner.id AND om.org_role = 'lead' AND om.status = 'active'
         ))`,
      [payload.membershipId, owner],
    );
    if (!rows.length) {
      await client.query('COMMIT');
      return { message: 'Membership no longer eligible for export' };
    }
    const accessToken = await getSheetsAccessToken(clientEmail, projectNumber, poolId, providerId);
    const result = await appendOnboardingIfMissing({ sheetId, accessToken }, rows[0]);
    await client.query('COMMIT');
    return {
      message:
        result === 'added' ? 'Membership added to onboarding tracker' : 'Membership already in onboarding tracker',
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
