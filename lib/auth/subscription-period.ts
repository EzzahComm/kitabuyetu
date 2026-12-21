// Shared by access checks and plan display. Renewal is due on the first
// uncovered date. Respect explicit expiry even before the renewal date.
// Legacy rows without either boundary get only their original billing cycle.
export const CURRENT_SUBSCRIPTION_SQL = `
  status IN ('active', 'trial')
  AND started_at <= NOW()
  AND (expires_at IS NULL OR expires_at > NOW())
  AND (next_billing_date IS NULL OR next_billing_date > CURRENT_DATE)
  AND (next_billing_date IS NOT NULL OR expires_at IS NOT NULL OR
    started_at + CASE billing_cycle
      WHEN 'annual' THEN INTERVAL '12 months'
      WHEN 'biannual' THEN INTERVAL '6 months'
      WHEN 'quarterly' THEN INTERVAL '3 months'
      ELSE INTERVAL '1 month'
    END > NOW())`;
