// All fragments refer to the subscriptions table as s. DATE boundaries are
// Nairobi calendar days regardless of the database session time zone.
export const billingToday = "(now() AT TIME ZONE 'Africa/Nairobi')::date";

// An explicit expiry is authoritative. Older paid rows only recorded the
// renewal date. Undated administrative grants retain their existing access.
export const paidUntil = `COALESCE(s.expires_at,
  s.next_billing_date::timestamp AT TIME ZONE 'Africa/Nairobi')`;

export const accessUntil = `(${paidUntil} +
  CASE WHEN s.status = 'active' THEN greatest(s.grace_period_days, 0) ELSE 0 END * interval '24 hours')`;

export const inSubscriptionWindow = `s.started_at <= now()
  AND COALESCE(${accessUntil}, 'infinity'::timestamptz) > now()`;

// Advance from the paid boundary, restoring the original anniversary day
// after a short month (Jan 31 -> Feb 28 -> Mar 31).
export const renewalDate = `LEAST(
  (date_trunc('month', base_date) + make_interval(months => $4::int + 1))::date - 1,
  (date_trunc('month', base_date) + make_interval(months => $4::int))::date
    + extract(day FROM anchor AT TIME ZONE 'Africa/Nairobi')::int - 1
)`;
