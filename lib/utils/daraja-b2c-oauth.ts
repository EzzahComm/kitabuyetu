/** Resolve the OAuth app for B2C payment requests. An incomplete override must never use the shared app. */
export function b2cPaymentOAuthCredentials(env: NodeJS.ProcessEnv = process.env) {
  const dedicated = env.MPESA_B2C_CONSUMER_KEY !== undefined || env.MPESA_B2C_CONSUMER_SECRET !== undefined;
  const key = (dedicated ? env.MPESA_B2C_CONSUMER_KEY : env.MPESA_CONSUMER_KEY)?.trim();
  const secret = (dedicated ? env.MPESA_B2C_CONSUMER_SECRET : env.MPESA_CONSUMER_SECRET)?.trim();
  return key && secret ? { key, secret } : null;
}
