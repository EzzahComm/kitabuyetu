import { env } from '@/lib/env';
import { isWhatsAppConfigured } from '@/lib/integrations/whatsapp-client';
import { ForbiddenError } from '@/lib/utils/errors';

export function controls(owner: string) {
  const pilot =
    process.env.COMMUNICATION_PILOT_IDS?.split(',')
      .map((s) => s.trim())
      .includes(owner) === true;
  const wallet = process.env.COMMUNICATION_WALLET_ENABLED === 'true' && pilot;
  const pricing = wallet && process.env.COMMUNICATION_PRICING_ENABLED === 'true';
  const billing =
    pricing && process.env.COMMUNICATION_BILLING_ENABLED === 'true' && process.env.WHATSAPP_BILLING_ENABLED === 'true';
  // Preview deployments can inherit production credentials. Never allow
  // a production shortcode or a production sender through a preview.
  const environmentMatches =
    env.MPESA_ENV === 'sandbox'
      ? process.env.VERCEL_ENV !== 'production' && process.env.COMMUNICATION_TEST_SENDER_ID === env.WHATSAPP_PHONE_ID
      : process.env.VERCEL_ENV === 'production' && process.env.COMMUNICATION_TEST_SENDER_ID !== env.WHATSAPP_PHONE_ID;
  const dispatch =
    environmentMatches &&
    billing &&
    !!env.WHATSAPP_PHONE_ID &&
    process.env.COMMUNICATION_APPROVED_SENDER_ID === env.WHATSAPP_PHONE_ID &&
    process.env.WHATSAPP_TEMPLATE_SENDS_ENABLED === 'true' &&
    isWhatsAppConfigured();
  const min = Number(process.env.COMMUNICATION_MIN_KES ?? 100),
    max = Number(process.env.COMMUNICATION_MAX_KES ?? 5000);
  const limits = Number.isSafeInteger(min) && Number.isSafeInteger(max) && min >= 100 && max >= min && max <= 250000;
  const topups =
    wallet &&
    limits &&
    dispatch &&
    !!process.env.MPESA_CALLBACK_TOKEN &&
    process.env.COMMUNICATION_TOPUPS_ENABLED === 'true' &&
    (env.MPESA_ENV === 'sandbox' || process.env.COMMUNICATION_LIVE_PAYMENTS_ENABLED === 'true');
  return {
    wallet,
    pricing,
    dispatch,
    topups,
    min,
    max,
    sponsorship: wallet && process.env.COMMUNICATION_SPONSORSHIP_ENABLED === 'true',
    schedule: dispatch && process.env.COMMUNICATION_AUTOMATION_ENABLED === 'true',
  };
}
export function requireEnabled(allowed: boolean) {
  if (!allowed) throw new ForbiddenError('This communication feature is disabled for this account.');
}
export const permissions = {
  view: ['secretary', 'treasurer', 'chairperson'],
  send: ['secretary', 'chairperson'],
  send_bulk: ['secretary', 'chairperson'],
  schedule: ['secretary', 'chairperson'],
  topup: ['secretary', 'treasurer', 'chairperson'],
  statement: ['treasurer', 'chairperson'],
  budget: ['treasurer', 'chairperson'],
};
export const monthStart = "date_trunc('month',now(),'Africa/Nairobi')";

// Production stays restricted until the pilot has been reconciled. The same
// restrictions can be exercised on a synthetic wallet without live credentials.
export function singleUsePilot() {
  return env.MPESA_ENV === 'production' || process.env.COMMUNICATION_SINGLE_USE_TEST === 'true';
}
