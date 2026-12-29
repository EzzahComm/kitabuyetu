import axios from 'axios';

// Provider text can echo request fields. Only display known phrases and
// numeric Daraja codes, never arbitrary response bodies or Axios config.
const reasons = [
  'Invalid Access Token',
  'Invalid grant type',
  'Invalid Credentials',
  'Invalid initiator information',
  'The initiator information is invalid',
  'Invalid SecurityCredential',
  'Invalid InitiatorName',
  'Invalid PartyA',
  'Invalid PartyB',
  'Invalid ShortCode',
  'Invalid Amount',
  'Invalid CommandID',
  'Invalid Remarks',
  'Invalid Occasion',
  'Invalid QueueTimeOutURL',
  'Invalid ResultURL',
  'Bad Request',
  'Bad Request - Invalid Access Token',
  'Unauthorized',
  'Forbidden',
  'Insufficient funds',
  'The balance is insufficient for the transaction',
  'Service unavailable',
  'Internal Server Error',
  'System busy',
  'Request timeout',
  'The initiator is not allowed to initiate this transaction',
];

export function providerFailure(code: unknown, message: unknown, status?: number) {
  const parts = ['Safaricom'];
  if (status && Number.isInteger(status) && status >= 400 && status <= 599) parts.push('HTTP ' + status);
  if (/^(?:[1-9]\d{0,3}|\d{3}\.\d{3}\.\d{2,4})$/.test(String(code))) parts.push(String(code));
  const phrase = typeof message === 'string' ? message.trim().replace(/\.$/, '').toLowerCase() : '';
  const safe = reasons.find((reason) => reason.toLowerCase() === phrase);
  if (safe) parts.push(safe);
  return parts.length > 1 ? parts.join(' · ') : 'Safaricom acknowledgement incomplete';
}

export function dispatchFailure(error: unknown) {
  if (!axios.isAxiosError(error)) return 'Payment outcome unknown';
  if (!error.response) {
    return ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code ?? '')
      ? 'Safaricom request timed out'
      : 'No Safaricom response';
  }
  const { data, status } = error.response;
  const url = error.config?.url;
  let stage = '';
  if (url?.includes('/oauth/')) stage = 'OAuth — ';
  else if (status === 401 || status === 403) {
    if (url?.startsWith('/mpesa/b2c/')) stage = 'B2C payment authorization — ';
    if (url?.startsWith('/mpesa/b2pochi/')) stage = 'Pochi payment authorization — ';
  }
  return (
    stage +
    providerFailure(
      data?.errorCode ?? data?.ResponseCode ?? data?.ResultCode,
      data?.errorMessage ?? data?.ResponseDescription ?? data?.ResultDesc,
      status,
    )
  );
}
