import { getVercelOidcToken } from '@vercel/oidc';
import { ExternalAccountClient } from 'google-auth-library';

/** Exchange the current Vercel request's OIDC identity for a short-lived Google token. */
export async function getSheetsAccessToken(
  serviceAccountEmail: string,
  projectNumber: string,
  poolId: string,
  providerId: string,
) {
  if (
    !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(serviceAccountEmail) ||
    !/^\d+$/.test(projectNumber) ||
    !/^[a-z0-9-]+$/.test(poolId) ||
    !/^[a-z0-9-]+$/.test(providerId)
  ) {
    throw new Error('Invalid Google workload identity configuration');
  }
  const audience = `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;
  const client = ExternalAccountClient.fromJSON({
    type: 'external_account',
    audience,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccountEmail}:generateAccessToken`,
    subject_token_supplier: { getSubjectToken: () => getVercelOidcToken({ audience: `https:${audience}` }) },
  });
  if (!client) throw new Error('Could not initialize Google workload identity');
  client.scopes = ['https://www.googleapis.com/auth/spreadsheets'];
  const { token } = await client.getAccessToken();
  if (!token) throw new Error('Google authentication returned no access token');
  return token;
}
