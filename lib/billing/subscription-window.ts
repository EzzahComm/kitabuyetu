// All fragments refer to the subscriptions table as s. DATE boundaries are
// Nairobi calendar days regardless of the database session time zone.
export const billingToday = "(now() AT TIME ZONE 'Africa/Nairobi')::date";

// PostgreSQL LEAST ignores a missing boundary. Neither a later renewal nor
// a later expiry can extend access past the first recorded cutoff.
export const paidUntil = `LEAST(s.expires_at,
  s.next_billing_date::timestamp AT TIME ZONE 'Africa/Nairobi')`;

// Match main's single-cycle limit on undated records. Grace is retained on
// renewals for finance review but does not grant access to paid features.
export const accessUntil = `COALESCE(${paidUntil},
  ((s.started_at AT TIME ZONE 'Africa/Nairobi') + CASE s.billing_cycle
    WHEN 'annual' THEN interval '12 months'
    WHEN 'biannual' THEN interval '6 months'
    WHEN 'quarterly' THEN interval '3 months'
    ELSE interval '1 month' END) AT TIME ZONE 'Africa/Nairobi')`;

export const inSubscriptionWindow = `s.started_at <= now() AND ${accessUntil} > now()`;

// Advance from the paid boundary, restoring the original anniversary day
// after a short month (Jan 31 -> Feb 28 -> Mar 31).
export const renewalDate = `LEAST(
  (date_trunc('month', base_date) + make_interval(months => $4::int + 1))::date - 1,
  (date_trunc('month', base_date) + make_interval(months => $4::int))::date
    + extract(day FROM anchor AT TIME ZONE 'Africa/Nairobi')::int - 1
)`;

// Only fixed SQL column references are accepted. Check inside the claim UPDATE
// so a queue read made before expiry cannot authorize a new provider request.
export function hasCurrentKitabuPlan(
  group: 'g.id' | 'q.group_id' | 'sr.group_id' | 'vendor_payments.group_id' | 'disbursement_requests.group_id',
) {
  return `EXISTS (SELECT 1 FROM subscriptions s WHERE s.group_id = ${group}
    AND s.product = 'kitabu_yetu' AND s.status IN ('active','trial') AND ${inSubscriptionWindow})`;
}
