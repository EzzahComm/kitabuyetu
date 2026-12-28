// Explicit one-shot balance query. No disbursement client or payment endpoint.

const e = process.env;
const group = process.argv[2];
let stage = 'configuration';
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
  const key = e.SUPABASE_SERVICE_ROLE_KEY;
  const base = new URL(e.NEXT_PUBLIC_SUPABASE_URL);
  if (!key || base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co')) throw Error();
  const url = base.origin + '/rest/v1/mpesa_transactions';
  const headers = {
    apikey: key,
    ...(key.startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}),
    'Content-Type': 'application/json',
  };
  const prior = await fetch(url + '?select=id&group_id=eq.' + group + '&transaction_type=eq.balance_query&limit=1', {
    headers,
    redirect: 'error',
  });
  if (!prior.ok || !(await prior.json()).length) throw Error();
  const callback = (kind) =>
    'https://kitabuyetu.vercel.app/api/v1/mpesa/balance?type=' +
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
  const saved = await fetch(url, {
    method: 'POST',
    headers,
    redirect: 'error',
    body: JSON.stringify({
      group_id: group,
      transaction_type: 'balance_query',
      direction: 'outbound',
      amount: 0,
      status: 'initiated',
      description: 'Standard callback balance verification',
      originator_conversation_id: d.OriginatorConversationID,
      conversation_id: d.ConversationID,
      is_test: false,
    }),
  });
  if (!saved.ok) throw Error();
  console.log('BALANCE_CHECK accepted');
} catch (err) {
  console.log('BALANCE_CHECK stopped', stage, /^[A-Z0-9_]{2,40}$/.test(err.code) ? err.code : '');
  process.exitCode = 1;
}
