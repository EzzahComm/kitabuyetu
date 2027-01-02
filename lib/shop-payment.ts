import type { OrderItem } from './enterprise-shop';
export function shopAmount(items: OrderItem[]) {
  const cents = items.reduce((sum, item) => sum + Math.round(Number(item.price) * 100) * item.quantity, 0);
  return Number.isSafeInteger(cents) && cents >= 100 && cents <= 25000000 && cents % 100 === 0 ? cents / 100 : null;
}
export function shopPaymentsEnabled() {
  return (
    process.env.VERCEL_ENV === 'production' &&
    process.env.MPESA_ENV === 'production' &&
    process.env.SAFIA_SHOP_MPESA_ENABLED === 'true' &&
    Boolean(
      process.env.MPESA_SHORTCODE &&
      process.env.MPESA_PASSKEY &&
      process.env.MPESA_CALLBACK_TOKEN &&
      process.env.MPESA_CONSUMER_KEY &&
      process.env.MPESA_CONSUMER_SECRET &&
      process.env.MPESA_CALLBACK_BASE_URL?.startsWith('https://'),
    )
  );
}
