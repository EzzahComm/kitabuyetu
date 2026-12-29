import { getSecurityCredential } from '@/lib/utils/mpesa-credential';
import { b2cPaymentOAuthCredentials } from '@/lib/utils/daraja-b2c-oauth';
import { ValidationError } from '@/lib/utils/errors';

// Local checks only. No OAuth request or payout should run while a Treasury row is locked.
export function assertPayoutReady(channel: 'b2b' | 'b2c' | 'pochi') {
  const env = process.env;
  const live = env.MPESA_ENV === 'production';
  const sender = channel === 'b2b' ? env.MPESA_SHORTCODE : (env.MPESA_B2C_SHORTCODE ?? env.MPESA_SHORTCODE);
  const base = env.MPESA_CALLBACK_BASE_URL?.replace(/\/$/, '');
  const fail = (field: string): never => {
    throw new ValidationError(
      `Daraja ${channel.toUpperCase()} unavailable. Check ${field} before submitting a payment.`,
    );
  };
  if ((!live && env.MPESA_ENV !== 'sandbox') || live !== (env.VERCEL_ENV === 'production'))
    fail('the payment environment');
  const oauthReady =
    channel === 'b2c'
      ? b2cPaymentOAuthCredentials(env)
      : env.MPESA_CONSUMER_KEY?.trim() && env.MPESA_CONSUMER_SECRET?.trim();
  if (!oauthReady) fail('OAuth configuration');
  if (!sender || !/^\d{5,10}$/.test(sender)) fail('the sender shortcode');
  if (
    !base ||
    !URL.canParse(base) ||
    new URL(base).protocol !== 'https:' ||
    new URL(base).origin !== base ||
    !env.MPESA_CALLBACK_TOKEN?.trim()
  )
    fail('the HTTPS callback origin and token');
  if (channel === 'b2c' && !['v1', 'v3'].includes(env.MPESA_B2C_API_VERSION ?? 'v1')) fail('the B2C API version');
  try {
    if (getSecurityCredential()?.trim()) return;
  } catch {
    // Never expose certificate, password or key details to Treasury users.
  }
  fail('the initiator credential');
}
