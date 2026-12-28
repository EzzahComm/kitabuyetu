// Explicit one-shot balance query. No disbursement client or payment endpoint.
import pg from 'pg';
const e = process.env;
const group = process.argv[2];
let stage = 'configuration';
const db = new pg.Client({ connectionString: e.DATABASE_URL, connectionTimeoutMillis: 7000, ssl: true });
const call = async (path, options) => {
  const res = await fetch('https://api.safaricom.co.ke' + path, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  const code = data.errorCode ?? data.ResponseCode;
  console.log('BALANCE_CHECK', stage, res.status, /^[0-9.]{1,14}$/.test(code) ? code : 'no-code');
  if (!res.ok || data.errorCode) throw Error();
  return data;
};
try {
  if (
    e.VERCEL_ENV !== 'production' ||
    e.MPESA_ENV !== 'production' ||
    !/^\w{8}(-\w{4}){3}-\w{12}$/.test(group) ||
    !/^\d{5,10}$/.test(e.MPESA_B2C_SHORTCODE) ||
    !e.MPESA_B2C_INITIATOR_NAME ||
    !e.MPESA_B2C_SECURITY_CREDENTIAL?.trim() ||
    !e.MPESA_CALLBACK_TOKEN ||
    !e.MPESA_CONSUMER_KEY ||
    !e.MPESA_CONSUMER_SECRET ||
    new URL(e.MPESA_CALLBACK_BASE_URL).origin !== 'https://kitabuyetu.vercel.app'
  )
    throw Error();
  stage = 'correlation setup';
  await db.connect();
  const prior = await db.query(
    "SELECT 1 FROM mpesa_transactions WHERE group_id=$1 AND transaction_type='balance_query' LIMIT 1",
    [group],
  );
  if (!prior.rowCount) throw Error();
  const callback = (kind) =>
    'https://kitabuyetu.vercel.app/api/v1/mpesa/b2c?type=balance_' +
    kind +
    '&token=' +
    encodeURIComponent(e.MPESA_CALLBACK_TOKEN);
  stage = 'oauth';
  const auth = await call('/oauth/v1/generate?grant_type=client_credentials', {
    headers: {
      Authorization: 'Basic ' + Buffer.from(e.MPESA_CONSUMER_KEY + ':' + e.MPESA_CONSUMER_SECRET).toString('base64'),
    },
  });
  if (!auth.access_token) throw Error();
  stage = 'balance';
  const d = await call('/mpesa/accountbalance/v1/query', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + auth.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Initiator: e.MPESA_B2C_INITIATOR_NAME,
      SecurityCredential: e.MPESA_B2C_SECURITY_CREDENTIAL.trim(),
      CommandID: 'AccountBalance',
      PartyA: e.MPESA_B2C_SHORTCODE,
      IdentifierType: '4',
      Remarks: 'Balance query',
      QueueTimeOutURL: callback('timeout'),
      ResultURL: callback('result'),
    }),
  });
  if (String(d.ResponseCode) !== '0' || !d.OriginatorConversationID || !d.ConversationID) throw Error();
  stage = 'correlation';
  await db.query(
    "INSERT INTO mpesa_transactions(group_id,transaction_type,direction,amount,status,description,originator_conversation_id,conversation_id,is_test) VALUES ($1,'balance_query','outbound',0,'initiated','B2C initiator balance verification',$2,$3,false)",
    [group, d.OriginatorConversationID, d.ConversationID],
  );
  console.log('BALANCE_CHECK accepted');
} catch (err) {
  console.log('BALANCE_CHECK stopped', stage, /^[A-Z0-9_]{2,40}$/.test(err.code) ? err.code : '');
  process.exitCode = 1;
} finally {
  await db.end().catch(() => {});
}
