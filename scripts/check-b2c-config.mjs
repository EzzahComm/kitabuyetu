// Read-only deployment diagnostics. Never print identifiers or secret values.
const e = process.env;
const s = e.MPESA_B2C_SHORTCODE ?? e.MPESA_SHORTCODE;
const n = e.MPESA_B2C_INITIATOR_NAME;
const c = e.MPESA_B2C_SECURITY_CREDENTIAL?.trim();
console.log(
  'B2C_CHECK',
  JSON.stringify({
    live: e.MPESA_ENV === 'production',
    v1: (e.MPESA_B2C_API_VERSION ?? 'v1') === 'v1',
    dedicatedOAuth: !!e.MPESA_B2C_CONSUMER_KEY?.trim() && !!e.MPESA_B2C_CONSUMER_SECRET?.trim(),
    partialDedicatedOAuth:
      (e.MPESA_B2C_CONSUMER_KEY !== undefined || e.MPESA_B2C_CONSUMER_SECRET !== undefined) &&
      !(e.MPESA_B2C_CONSUMER_KEY?.trim() && e.MPESA_B2C_CONSUMER_SECRET?.trim()),
    specificSender: !!e.MPESA_B2C_SHORTCODE,
    senderFormat: /^[0-9]{5,10}$/.test(s),
    explicitInitiator: !!n?.trim(),
    cleanName: !!n && n === n.trim(),
    credentialShape: !!c && c.length >= 300 && /^[A-Za-z0-9+/]+={0,2}$/.test(c),
    passwordSet: !!e.MPESA_B2C_INITIATOR_PASSWORD?.trim(),
    callbackOrigin: [
      'https://kitabuyetu.co.ke',
      'https://www.kitabuyetu.co.ke',
      'https://kitabuyetu.vercel.app',
    ].includes(e.MPESA_CALLBACK_BASE_URL),
    callbackToken: !!e.MPESA_CALLBACK_TOKEN?.trim(),
  }),
);
